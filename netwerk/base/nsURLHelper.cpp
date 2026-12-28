/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsURLHelper.h"

#include <utility>

#include "mozilla/AppShutdown.h"
#include "mozilla/CompactPair.h"
#include "mozilla/Mutex.h"
#include "mozilla/Preferences.h"
#include "mozilla/StaticPrefs_network.h"
#include "mozilla/TextUtils.h"
#include "mozilla/net/DNS.h"
#include "mozilla/net/rust_helper.h"
#include "nsASCIIMask.h"
#include "nsCOMPtr.h"
#include "nsCRT.h"
#include "nsDOMString.h"
#include "nsEscape.h"
#include "nsIFile.h"
#include "nsURLParsers.h"
#include "prnetdb.h"

using namespace mozilla;

//----------------------------------------------------------------------------
// Init/Shutdown
//----------------------------------------------------------------------------

// We protect only the initialization with the mutex, such that we cannot
// annotate the following static variables.
static StaticMutex gInitLock MOZ_ANNOTATED;
// The relaxed memory ordering is fine here as we write this only when holding
// gInitLock and only ever set it true once during EnsureGlobalsAreInited.
static Atomic<bool, MemoryOrdering::Relaxed> gInitialized(false);
static StaticRefPtr<nsBaseURLParser> gNoAuthURLParser;
static StaticRefPtr<nsBaseURLParser> gAuthURLParser;
static StaticRefPtr<nsBaseURLParser> gStdURLParser;

static void EnsureGlobalsAreInited() {
  if (!gInitialized) {
    StaticMutexAutoLock lock(gInitLock);
    // Taking the lock will sync us with any other thread's write in case we
    // saw a stale value above, thus we need to check again.
    if (gInitialized) {
      return;
    }

    // Constructed directly, not via the component manager: nsStandardURL needs
    // the concrete type. The contract IDs stay registered for other consumers.
    gNoAuthURLParser = new nsNoAuthURLParser();
    gAuthURLParser = new nsAuthURLParser();
    gStdURLParser = new nsStdURLParser();

    gInitialized = true;
  }
}

void net_ShutdownURLHelper() {
  if (gInitialized) {
    // We call this late in XPCOM shutdown when there is only the main thread
    // left, so we can safely release the static pointers here.
    MOZ_ASSERT(AppShutdown::IsInOrBeyond(ShutdownPhase::XPCOMShutdownFinal));
    gNoAuthURLParser = nullptr;
    gAuthURLParser = nullptr;
    gStdURLParser = nullptr;
    // We keep gInitialized true to protect us from resurrection.
  }
}

//----------------------------------------------------------------------------
// nsIURLParser getters
//----------------------------------------------------------------------------

already_AddRefed<nsBaseURLParser> net_GetAuthURLParser() {
  EnsureGlobalsAreInited();
  RefPtr<nsBaseURLParser> keepMe = gAuthURLParser;
  return keepMe.forget();
}

already_AddRefed<nsBaseURLParser> net_GetNoAuthURLParser() {
  EnsureGlobalsAreInited();
  RefPtr<nsBaseURLParser> keepMe = gNoAuthURLParser;
  return keepMe.forget();
}

already_AddRefed<nsBaseURLParser> net_GetStdURLParser() {
  EnsureGlobalsAreInited();
  RefPtr<nsBaseURLParser> keepMe = gStdURLParser;
  return keepMe.forget();
}

//---------------------------------------------------------------------------
// GetFileFromURLSpec implementations
//---------------------------------------------------------------------------
nsresult net_GetURLSpecFromDir(nsIFile* aFile, nsACString& result) {
  nsAutoCString escPath;
  nsresult rv = net_GetURLSpecFromActualFile(aFile, escPath);
  if (NS_FAILED(rv)) return rv;

  if (escPath.Last() != '/') {
    escPath += '/';
  }

  result = std::move(escPath);
  return NS_OK;
}

nsresult net_GetURLSpecFromFile(nsIFile* aFile, nsACString& result) {
  nsAutoCString escPath;
  nsresult rv = net_GetURLSpecFromActualFile(aFile, escPath);
  if (NS_FAILED(rv)) return rv;

  // if this file references a directory, then we need to ensure that the
  // URL ends with a slash.  this is important since it affects the rules
  // for relative URL resolution when this URL is used as a base URL.
  // if the file does not exist, then we make no assumption about its type,
  // and simply leave the URL unmodified.
  if (escPath.Last() != '/') {
    bool dir;
    rv = aFile->IsDirectory(&dir);
    if (NS_SUCCEEDED(rv) && dir) escPath += '/';
  }

  result = std::move(escPath);
  return NS_OK;
}

//----------------------------------------------------------------------------
// file:// URL parsing
//----------------------------------------------------------------------------

nsresult net_ParseFileURL(const nsACString& inURL, nsACString& outDirectory,
                          nsACString& outFileBaseName,
                          nsACString& outFileExtension) {
  nsresult rv;

  if (inURL.Length() >
      (uint32_t)StaticPrefs::network_standard_url_max_length()) {
    return NS_ERROR_MALFORMED_URI;
  }

  outDirectory.Truncate();
  outFileBaseName.Truncate();
  outFileExtension.Truncate();

  const nsPromiseFlatCString& flatURL = PromiseFlatCString(inURL);
  const char* url = flatURL.get();

  nsAutoCString scheme;
  rv = net_ExtractURLScheme(flatURL, scheme);
  if (NS_FAILED(rv)) return rv;

  if (!scheme.EqualsLiteral("file")) {
    NS_ERROR("must be a file:// url");
    return NS_ERROR_UNEXPECTED;
  }

  RefPtr<nsBaseURLParser> parser = net_GetNoAuthURLParser();
  NS_ENSURE_TRUE(parser, NS_ERROR_UNEXPECTED);

  uint32_t pathPos, filepathPos, directoryPos, basenamePos, extensionPos;
  int32_t pathLen, filepathLen, directoryLen, basenameLen, extensionLen;

  // invoke the parser to extract the URL path
  rv = parser->ParseURL(url, flatURL.Length(), nullptr,
                        nullptr,           // don't care about scheme
                        nullptr, nullptr,  // don't care about authority
                        &pathPos, &pathLen);
  if (NS_FAILED(rv)) return rv;

  // invoke the parser to extract filepath from the path
  rv = parser->ParsePath(url + pathPos, pathLen, &filepathPos, &filepathLen,
                         nullptr, nullptr,   // don't care about query
                         nullptr, nullptr);  // don't care about ref
  if (NS_FAILED(rv)) return rv;

  filepathPos += pathPos;

  // invoke the parser to extract the directory and filename from filepath
  rv = parser->ParseFilePath(url + filepathPos, filepathLen, &directoryPos,
                             &directoryLen, &basenamePos, &basenameLen,
                             &extensionPos, &extensionLen);
  if (NS_FAILED(rv)) return rv;

  if (directoryLen > 0) {
    outDirectory = Substring(inURL, filepathPos + directoryPos, directoryLen);
  }
  if (basenameLen > 0) {
    outFileBaseName = Substring(inURL, filepathPos + basenamePos, basenameLen);
  }
  if (extensionLen > 0) {
    outFileExtension =
        Substring(inURL, filepathPos + extensionPos, extensionLen);
  }
  // since we are using a no-auth url parser, there will never be a host
  // XXX not strictly true... file://localhost/foo/bar.html is a valid URL

  return NS_OK;
}

//----------------------------------------------------------------------------
// path manipulation functions
//----------------------------------------------------------------------------

// Replace all /./ with a / while resolving URLs
// But only till #?
mozilla::Maybe<mozilla::CompactPair<uint32_t, uint32_t>> net_CoalesceDirs(
    char* path, size_t* aResultLength) {
  MOZ_ASSERT(*path == '/', "We expect the path to begin with /");
  if (*path != '/') {
    return Nothing();
  }

  auto result = net::rust_net_coalesce_path(reinterpret_cast<uint8_t*>(path),
                                            strlen(path));
  path[result.length] = '\0';
  if (aResultLength) {
    *aResultLength = result.length;
  }
  return Some(
      MakeCompactPair(uint32_t(result.last_slash), uint32_t(result.path_end)));
}

//----------------------------------------------------------------------------
// scheme fu
//----------------------------------------------------------------------------

nsresult net_ExtractURLScheme(const nsACString& inURI, nsACString& scheme) {
  // The output may be the same string as the input.
  nsAutoCString normalized;
  if (!mozilla::net::rust_net_extract_scheme(&inURI, &normalized)) {
    return NS_ERROR_MALFORMED_URI;
  }
  scheme = std::move(normalized);
  return NS_OK;
}

bool net_IsValidScheme(const nsACString& scheme) {
  return mozilla::net::rust_net_is_valid_scheme(&scheme);
}

bool net_IsAbsoluteURL(const nsACString& uri) {
  return mozilla::net::rust_net_is_absolute_url(&uri);
}

void net_FilterURIString(const nsACString& input, nsACString& result) {
  if (&input == &result) {
    result.Truncate();
    return;
  }
  mozilla::net::rust_net_filter_uri_string(&input, &result);
}

nsresult net_FilterAndEscapeURI(const nsACString& aInput, uint32_t aFlags,
                                const ASCIIMaskArray& aFilterMask,
                                nsACString& aResult) {
  aResult.Truncate();

  uint32_t length;
  const uint32_t start = mozilla::net::rust_net_trim_uri(&aInput, &length);
  return NS_EscapeAndFilterURL(Substring(aInput, start, length), aFlags,
                               &aFilterMask, aResult, fallible);
}

//----------------------------------------------------------------------------
// miscellaneous (i.e., stuff that should really be elsewhere)
//----------------------------------------------------------------------------

static inline void ToLower(char& c) {
  if ((unsigned)(c - 'A') <= (unsigned)('Z' - 'A')) c += 'a' - 'A';
}

void net_ToLowerCase(char* str, uint32_t length) {
  for (char* end = str + length; str < end; ++str) ToLower(*str);
}

void net_ToLowerCase(char* str) {
  for (; *str; ++str) ToLower(*str);
}

char* net_FindCharInSet(const char* iter, const char* stop, const char* set) {
  for (; iter != stop && *iter; ++iter) {
    for (const char* s = set; *s; ++s) {
      if (*iter == *s) return (char*)iter;
    }
  }
  return (char*)iter;
}

char* net_FindCharNotInSet(const char* iter, const char* stop,
                           const char* set) {
repeat:
  for (const char* s = set; *s; ++s) {
    if (*iter == *s) {
      if (++iter == stop) break;
      goto repeat;
    }
  }
  return (char*)iter;
}

char* net_RFindCharNotInSet(const char* stop, const char* iter,
                            const char* set) {
  --iter;
  --stop;

  if (iter == stop) return (char*)iter;

repeat:
  for (const char* s = set; *s; ++s) {
    if (*iter == *s) {
      if (--iter == stop) break;
      goto repeat;
    }
  }
  return (char*)iter;
}

void net_ParseContentType(const nsACString& aHeaderStr,
                          nsACString& aContentType, nsACString& aContentCharset,
                          bool* aHadCharset) {
  int32_t dummy1, dummy2;
  net_ParseContentType(aHeaderStr, aContentType, aContentCharset, aHadCharset,
                       &dummy1, &dummy2);
}

void net_ParseContentType(const nsACString& aHeaderStr,
                          nsACString& aContentType, nsACString& aContentCharset,
                          bool* aHadCharset, int32_t* aCharsetStart,
                          int32_t* aCharsetEnd) {
  nsAutoCString type, charset;
  auto changes = net::rust_net_parse_content_type(&aHeaderStr, &aContentType,
                                                  false, &type, &charset);
  if (changes.changed_type) {
    aContentType = std::move(type);
  }
  *aHadCharset = changes.had_charset;
  if (changes.had_charset) {
    aContentCharset = std::move(charset);
  }
  if (changes.parameter_start >= 0) {
    *aCharsetStart = changes.parameter_start;
    *aCharsetEnd = changes.parameter_end;
  }
}

void net_ParseRequestContentType(const nsACString& aHeaderStr,
                                 nsACString& aContentType,
                                 nsACString& aContentCharset,
                                 bool* aHadCharset) {
  nsAutoCString type, charset;
  const auto& empty = EmptyCString();
  auto changes = net::rust_net_parse_content_type(&aHeaderStr, &empty, true,
                                                  &type, &charset);
  aContentType = std::move(type);
  aContentCharset = std::move(charset);
  *aHadCharset = changes.had_charset;
}

bool net_IsValidDNSHost(const nsACString& host) {
  // The host name is limited to 253 ascii characters.
  if (host.Length() > 253) {
    return false;
  }

  if (mozilla::net::rust_net_has_dns_name_chars(&host)) {
    return true;
  }

  // Might be a valid IPv6 link-local address containing a percent sign
  return mozilla::net::HostIsIPLiteral(host);
}

bool net_IsValidIPv4Addr(const nsACString& aAddr) {
  return mozilla::net::rust_net_is_valid_ipv4_addr(&aAddr);
}

bool net_IsValidIPv6Addr(const nsACString& aAddr) {
  return mozilla::net::rust_net_is_valid_ipv6_addr(&aAddr);
}

bool net_GetDefaultStatusTextForCode(uint16_t aCode, nsACString& aOutText) {
  uint32_t length = 0;
  if (const char* text = net::rust_net_reason_phrase(aCode, &length)) {
    aOutText.AssignLiteral(text, length);
    return true;
  }
  aOutText.AssignLiteral("No Reason Phrase");
  return false;
}

namespace mozilla {

bool URLParams::Has(const nsACString& aName) {
  return net::rust_net_has_param(&mParams, &aName, nullptr);
}

bool URLParams::Has(const nsACString& aName, const nsACString& aValue) {
  return net::rust_net_has_param(&mParams, &aName, &aValue);
}

void URLParams::Get(const nsACString& aName, nsACString& aRetval) {
  const nsCString name(aName);
  net::rust_net_get_param(&mParams, &name, &aRetval);
}

void URLParams::GetAll(const nsACString& aName, nsTArray<nsCString>& aRetval) {
  const nsCString name(aName);
  net::rust_net_get_all_params(&mParams, &name, &aRetval);
}

void URLParams::Append(const nsACString& aName, const nsACString& aValue) {
  const nsCString name(aName), value(aValue);
  net::rust_net_append_param(&mParams, &name, &value);
}

void URLParams::Set(const nsACString& aName, const nsACString& aValue) {
  const nsCString name(aName), value(aValue);
  net::rust_net_set_param(&mParams, &name, &value);
}

void URLParams::Delete(const nsACString& aName) {
  const nsCString name(aName);
  net::rust_net_delete_param(&mParams, &name, nullptr);
}

void URLParams::Delete(const nsACString& aName, const nsACString& aValue) {
  const nsCString name(aName), value(aValue);
  net::rust_net_delete_param(&mParams, &name, &value);
}

/* static */
void URLParams::DecodeString(const nsACString& aInput, nsACString& aOutput) {
  const uint32_t start = aOutput.Length();
  aOutput.Append(aInput);
  net::rust_net_decode_url_param(&aOutput, start);
}

/* static */
bool URLParams::ParseNextInternal(const nsACString& aInput, uint32_t& aOffset,
                                  bool aShouldDecode, nsACString& aName,
                                  nsACString& aValue, bool& aHasEquals) {
  return net::rust_net_next_url_param(&aInput, &aOffset, aShouldDecode, &aName,
                                      &aValue, &aHasEquals);
}

/* static */
bool URLParams::Extract(const nsACString& aInput, const nsACString& aName,
                        nsACString& aValue) {
  aValue.SetIsVoid(true);
  return !URLParams::Parse(
      aInput, true,
      [&aName, &aValue](const nsACString& name, nsCString&& value) {
        if (aName == name) {
          aValue = std::move(value);
          return false;
        }
        return true;
      });
}

void URLParams::ParseInput(const nsACString& aInput) {
  const nsCString input(aInput);
  net::rust_net_parse_params(&mParams, &input);
}

void URLParams::SerializeString(const nsACString& aInput, nsACString& aValue) {
  if (&aInput == &aValue) {
    const nsCString source(aInput);
    net::rust_net_serialize_url_param(&source, &aValue);
    return;
  }
  net::rust_net_serialize_url_param(&aInput, &aValue);
}

void URLParams::Serialize(nsACString& aValue, bool aEncode) const {
  net::rust_net_serialize_params(&mParams, aEncode, &aValue);
}

void URLParams::Sort() { net::rust_net_sort_params(&mParams); }

}  // namespace mozilla
