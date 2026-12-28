#include "IPv4Parser.h"
#include "gtest/MozGTestBench.h"  // For MOZ_GTEST_BENCH
#include "gtest/gtest.h"
#include "mozilla/Base64.h"
#include "mozilla/Encoding.h"
#include "mozilla/Preferences.h"
#include "mozilla/ipc/URIUtils.h"
#include "mozilla/net/rust_helper.h"
#include "nsCOMPtr.h"
#include "nsComponentManagerUtils.h"
#include "nsEscape.h"
#include "nsIFile.h"
#include "nsIStandardURL.h"
#include "nsIURIMutator.h"
#include "nsIURL.h"
#include "nsNetCID.h"
#include "nsNetUtil.h"
#include "nsPrintfCString.h"
#include "nsSerializationHelper.h"
#include "nsString.h"
#include "nsURLHelper.h"

using namespace mozilla;

nsresult Test_NormalizeIPv4(const nsACString& host, nsCString& result) {
  return net::IPv4Parser::NormalizeIPv4(host, result);
}

TEST(TestStandardURL, Simple)
{
  nsCOMPtr<nsIURI> url;
  ASSERT_EQ(NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                .SetSpec("http://example.com"_ns)
                .Finalize(url),
            NS_OK);
  ASSERT_TRUE(url);

  ASSERT_EQ(NS_MutateURI(url).SetSpec("http://example.com"_ns).Finalize(url),
            NS_OK);

  nsAutoCString out;

  ASSERT_EQ(url->GetSpec(out), NS_OK);
  ASSERT_TRUE(out == "http://example.com/"_ns);

  ASSERT_EQ(url->Resolve("foo.html?q=45"_ns, out), NS_OK);
  ASSERT_TRUE(out == "http://example.com/foo.html?q=45"_ns);

  ASSERT_EQ(NS_MutateURI(url).SetScheme("foo"_ns).Finalize(url), NS_OK);

  ASSERT_EQ(url->GetScheme(out), NS_OK);
  ASSERT_TRUE(out == "foo"_ns);

  ASSERT_EQ(url->GetHost(out), NS_OK);
  ASSERT_TRUE(out == "example.com"_ns);
  ASSERT_EQ(NS_MutateURI(url).SetHost("www.yahoo.com"_ns).Finalize(url), NS_OK);
  ASSERT_EQ(url->GetHost(out), NS_OK);
  ASSERT_TRUE(out == "www.yahoo.com"_ns);

  ASSERT_EQ(NS_MutateURI(url)
                .SetPathQueryRef(nsLiteralCString(
                    "/some-path/one-the-net/about.html?with-a-query#for-you"))
                .Finalize(url),
            NS_OK);
  ASSERT_EQ(url->GetPathQueryRef(out), NS_OK);
  ASSERT_TRUE(out ==
              nsLiteralCString(
                  "/some-path/one-the-net/about.html?with-a-query#for-you"));

  ASSERT_EQ(NS_MutateURI(url)
                .SetQuery(nsLiteralCString(
                    "a=b&d=c&what-ever-you-want-to-be-called=45"))
                .Finalize(url),
            NS_OK);
  ASSERT_EQ(url->GetQuery(out), NS_OK);
  ASSERT_TRUE(out == "a=b&d=c&what-ever-you-want-to-be-called=45"_ns);

  ASSERT_EQ(NS_MutateURI(url).SetRef("#some-book-mark"_ns).Finalize(url),
            NS_OK);
  ASSERT_EQ(url->GetRef(out), NS_OK);
  ASSERT_TRUE(out == "some-book-mark"_ns);
}

TEST(TestStandardURL, ExtractFirstDecodedURLParam)
{
  nsCString value;
  EXPECT_TRUE(URLParams::Extract("&&skip=%FF&%61+b=one%2Btwo&a+b=last"_ns,
                                 "a b"_ns, value));
  EXPECT_EQ(value, "one+two"_ns);
  EXPECT_TRUE(URLParams::Extract("bad=%GG&%ff=%00"_ns, "\xef\xbf\xbd"_ns, value));
  EXPECT_EQ(value, "\0"_ns);
  EXPECT_TRUE(URLParams::Extract("&&flag&flag=later"_ns, "flag"_ns, value));
  EXPECT_TRUE(value.IsEmpty());
  EXPECT_FALSE(value.IsVoid());
  EXPECT_TRUE(URLParams::Extract("&&=empty-key"_ns, ""_ns, value));
  EXPECT_EQ(value, "empty-key"_ns);
  EXPECT_FALSE(URLParams::Extract("&&=empty-key"_ns, "absent"_ns, value));
  EXPECT_TRUE(value.IsVoid());
}

TEST(TestStandardURL, ParseURLParamFields)
{
  const auto query = "&&x&x=&=a=b&&%26=%3D+\xff&stop&after&&"_ns;
  for (const bool decode : {false, true}) {
    unsigned seen = 0;
    const nsLiteralCString names[] = {"x"_ns, "x"_ns, ""_ns,
                                      decode ? "&"_ns : "%26"_ns, "stop"_ns};
    const nsLiteralCString values[] = {
        ""_ns, ""_ns, "a=b"_ns,
        decode ? "= \xef\xbf\xbd"_ns : "%3D+\xef\xbf\xbd"_ns, ""_ns};
    constexpr bool equals[] = {false, true, true, true, false};
    EXPECT_FALSE(URLParams::ParseWithEquals(
        query, decode,
        [&](const nsCString& name, const nsCString& value, bool hasEquals) {
          EXPECT_EQ(name, names[seen]);
          EXPECT_EQ(value, values[seen]);
          EXPECT_EQ(hasEquals, equals[seen]);
          return ++seen < std::size(names);
        }));
    EXPECT_EQ(seen, std::size(names));
  }
  EXPECT_TRUE(URLParams::Parse("&&&"_ns, true, [](auto&&, auto&&) {
    ADD_FAILURE() << "Empty segments should be skipped";
    return false;
  }));
}

TEST(TestStandardURL, QueryCollectionMutationAndReuse)
{
  URLParams params;
  params.ParseInput("k=old&other=x&k=two&k=two&empty=&plus=%2B"_ns);
  EXPECT_TRUE(params.Has("empty"_ns, ""_ns));
  EXPECT_FALSE(params.Has("missing"_ns));
  nsCString result("missing");
  params.Get(result, result);
  EXPECT_TRUE(result.IsVoid());
  params.Get("empty"_ns, result);
  EXPECT_TRUE(result.IsEmpty());
  EXPECT_FALSE(result.IsVoid());

  nsTArray<nsCString> values;
  params.GetAll("k"_ns, values);
  ASSERT_EQ(values.Length(), 3u);
  EXPECT_EQ(values[0], "old"_ns);
  EXPECT_EQ(values[2], "two"_ns);
  params.Delete("k"_ns, "two"_ns);
  EXPECT_FALSE(params.Has("k"_ns, "two"_ns));
  params.Append("k"_ns, "duplicate"_ns);
  params.Set(params.GetKeyAtIndex(0), params.GetValueAtIndex(1));
  params.Set("tail"_ns, "a b"_ns);
  params.Serialize(result, true);
  EXPECT_EQ(result, "k=x&other=x&empty=&plus=%2B&tail=a+b"_ns);
  params.Delete(params.GetKeyAtIndex(1));
  params.Serialize(result, false);
  EXPECT_EQ(result, "k=x&empty=&plus=+&tail=a b"_ns);

  params.GetAll("other"_ns, values);
  EXPECT_TRUE(values.IsEmpty());
  params.Append("nested"_ns, "a=b"_ns);
  params.ParseInput(params.GetValueAtIndex(params.Length() - 1));
  ASSERT_EQ(params.Length(), 1u);
  EXPECT_TRUE(params.Has("a"_ns, "b"_ns));
  params.ParseInput("&&"_ns);
  EXPECT_EQ(params.Length(), 0u);
  params.Serialize(result, false);
  EXPECT_TRUE(result.IsEmpty());
}

TEST(TestStandardURL, SerializeLongQueryFields)
{
  for (uint32_t length : {510u, 511u, 512u, 513u, 1025u}) {
    nsCString field;
    for (uint32_t i = 0; i < length; ++i) {
      field.Append('x');
    }
    URLParams params;
    params.Append("k"_ns, field);
    params.Append(field, "& "_ns);
    for (bool encode : {false, true}) {
      nsCString expected("k=");
      expected.Append(field);
      expected.Append('&');
      expected.Append(field);
      expected.Append(encode ? "=%26+" : "=& ");
      nsCString serialized;
      params.Serialize(serialized, encode);
      EXPECT_EQ(serialized, expected);
    }
  }
}

TEST(TestStandardURL, SortURLParamKeys)
{
  URLParams params;
  const nsLiteralCString keys[] = {"\xef\xbf\xbd"_ns,
                                   "\xee\x80\x80"_ns,
                                   "\xf0\x90\x80\x80"_ns,
                                   "a\0z"_ns,
                                   ""_ns,
                                   "a"_ns,
                                   "\xff"_ns,
                                   "a\0"_ns,
                                   "\xf0\x90\x80\x81"_ns,
                                   "\xed\x9f\xbf"_ns,
                                   "a"_ns};
  for (unsigned i = 0; i < std::size(keys); ++i) {
    params.Append(keys[i], nsPrintfCString("%u", i));
  }
  params.Sort();

  constexpr unsigned order[] = {4, 5, 10, 7, 3, 9, 2, 8, 1, 0, 6};
  for (unsigned i = 0; i < std::size(order); ++i) {
    EXPECT_EQ(params.GetKeyAtIndex(i), keys[order[i]]);
    EXPECT_EQ(params.GetValueAtIndex(i), nsPrintfCString("%u", order[i]));
  }
}

TEST(TestStandardURL, CompareURLParamKeys)
{
  const nsLiteralCString suffixes[] = {""_ns,
                                       "x"_ns,
                                       "\0"_ns,
                                       "\xc2\x80"_ns,
                                       "\xe0\xa0\x80"_ns,
                                       "\xf4\x8f\xbf\xbf"_ns,
                                       "\xef\xbf\xbf"_ns,
                                       "\xe2\x82"_ns,
                                       "\x80"_ns,
                                       "\xed\xa0\x80"_ns,
                                       "\xef\xbf\xbd"_ns};
  for (const auto& a : suffixes) {
    for (const auto& b : suffixes) {
      nsAutoCString lhs("shared"), rhs("shared");
      lhs.Append(a);
      rhs.Append(b);
      const auto expected =
          Compare(NS_ConvertUTF8toUTF16(lhs), NS_ConvertUTF8toUTF16(rhs));
      const auto actual = net::rust_net_compare_url_param_keys(&lhs, &rhs);
      EXPECT_EQ(actual < 0, expected < 0);
      EXPECT_EQ(actual > 0, expected > 0);
    }
  }
}

TEST(TestStandardURL, SerializeURLParamBytes)
{
  nsAutoCString bytes, expected("prefix:");
  for (unsigned byte = 0; byte <= 255; ++byte) {
    bytes.Append(static_cast<char>(byte));
    if (byte == ' ') {
      expected.Append('+');
    } else if (('A' <= byte && byte <= 'Z') || ('a' <= byte && byte <= 'z') ||
               ('0' <= byte && byte <= '9') || byte == '*' || byte == '-' ||
               byte == '.' || byte == '_') {
      expected.Append(static_cast<char>(byte));
    } else {
      expected.AppendPrintf("%%%02X", byte);
    }
  }

  nsAutoCString result("prefix:");
  URLParams::SerializeString(""_ns, result);
  EXPECT_EQ(result, "prefix:"_ns);
  URLParams::SerializeString(bytes, result);
  EXPECT_EQ(result, expected);
}

TEST(TestStandardURL, SerializeURLParamInPlace)
{
  nsAutoCString value("a+b");
  URLParams::SerializeString(value, value);
  EXPECT_EQ(value, "a+ba%2Bb"_ns);
}

TEST(TestStandardURL, DecodeURLParam)
{
  nsAutoCString result("p+%20:");
  URLParams::DecodeString("%EF%BB%BF+%2b%2520%2F%00%fF%2X%"_ns, result);
  EXPECT_EQ(result, "p+%20:\xef\xbb\xbf +%20/\0\xef\xbf\xbd%2X%"_ns);
  result.Assign("\xe2"_ns);
  URLParams::DecodeString("%82%ac"_ns, result);
  EXPECT_EQ(result, "\xe2\x82\xac"_ns);
  URLParams::DecodeString("%A%%2b+"_ns, result);
  EXPECT_EQ(result, "\xe2\x82\xac%A%+ "_ns);
}

TEST(TestStandardURL, DecodeURLParamByteValues)
{
  for (unsigned byte = 0; byte <= 255; ++byte) {
    nsAutoCString raw;
    raw.Append(static_cast<char>(byte));
    nsAutoCString expected;
    ASSERT_TRUE(
        NS_SUCCEEDED(UTF_8_ENCODING->DecodeWithoutBOMHandling(raw, expected)));
    nsAutoCString result;
    URLParams::DecodeString(nsPrintfCString("%%%02x", byte), result);
    EXPECT_EQ(result, expected) << byte;
  }
}

TEST(TestStandardURL, NormalizeWindowsFileURL)
{
  nsAutoCString result("prefix:");
  auto normalize = [&](const nsACString& url) {
    return net::rust_net_normalize_windows_file_url(&url, &result);
  };
  EXPECT_FALSE(normalize(""_ns));
  EXPECT_FALSE(normalize("file:///C:/a"_ns));
  EXPECT_FALSE(normalize("a#b\\c"_ns));
  EXPECT_EQ(result, "prefix:"_ns);
  EXPECT_TRUE(normalize("file:///C:\\\\a%5C?b\\\0\xff#c\\d"_ns));
  EXPECT_EQ(result, "prefix:file:///C://a%5C?b/\0\xff#c\\d"_ns);
  EXPECT_TRUE(normalize("\\"_ns));
  EXPECT_EQ(result, "prefix:file:///C://a%5C?b/\0\xff#c\\d/"_ns);
}

#ifdef XP_WIN
TEST(TestStandardURL, FileFromWindowsURL)
{
  nsCOMPtr<nsIFile> file;
  ASSERT_EQ(net_GetFileFromURLSpec("file:///C:\\dir\\name.txt#ref\\x"_ns,
                                   getter_AddRefs(file)),
            NS_OK);
  nsAutoString path;
  ASSERT_EQ(file->GetPath(path), NS_OK);
  EXPECT_EQ(path, u"C:\\dir\\name.txt"_ns);
}
#endif

TEST(TestStandardURL, FilterAndEscapeURI)
{
  const auto& mask = ASCIIMask::MaskCRLFTab();
  const auto flags = esc_FilePath | esc_AlwaysCopy;
  nsAutoCString result("stale");
  nsAutoCString expected;
  ASSERT_EQ(NS_EscapeAndFilterURL("a b\t\0\xffz"_ns, flags, &mask, expected,
                                  fallible),
            NS_OK);
  ASSERT_EQ(net_FilterAndEscapeURI("\0 \ra b\t\0\xffz\x1f "_ns, flags, mask,
                                   result),
            NS_OK);
  EXPECT_EQ(result, expected);
  ASSERT_EQ(net_FilterAndEscapeURI("\0\x1f "_ns, flags, mask, result), NS_OK);
  EXPECT_TRUE(result.IsEmpty());
}

TEST(TestStandardURL, FilterURIString)
{
  nsCString result("previous"_ns);
  net_FilterURIString("\0\x1f a \0\v\f\x1f\t\r\nb\xff \r"_ns, result);
  EXPECT_EQ("a \0\v\f\037b\xff"_ns, result);
  net_FilterURIString("\0\t\n "_ns, result);
  EXPECT_TRUE(result.IsEmpty());

  nsCString clean;
  clean.AppendLiteral("https://example.org/file?query=unmodified");
  net_FilterURIString(clean, result);
  EXPECT_EQ(clean, result);
  EXPECT_EQ(clean.BeginReading(), result.BeginReading());

  net_FilterURIString(result, result);
  EXPECT_TRUE(result.IsEmpty());
}

TEST(TestStandardURL, FilterURIByteValues)
{
  for (unsigned byte = 0; byte < 256; ++byte) {
    nsCString input;
    input.Append(char(byte));
    input.Append('x');
    input.Append(char(byte));
    input.Append('y');
    input.Append(char(byte));

    nsAutoCString expected;
    if (byte > 0x20) {
      expected.Assign(input);
    } else {
      expected.Append('x');
      if (byte != '\r' && byte != '\n' && byte != '\t') {
        expected.Append(char(byte));
      }
      expected.Append('y');
    }
    nsCString result(input);
    net_FilterURIString(input, result);
    EXPECT_EQ(expected, result) << byte;
    EXPECT_EQ(5u, input.Length()) << byte;
    EXPECT_EQ(char(byte), input[2]) << byte;
  }
}

TEST(TestStandardURL, ExtractScheme)
{
  nsAutoCString scheme;
  EXPECT_EQ(NS_OK, net_ExtractURLScheme("\0\x1f X+1.-\r\nZ\t:data"_ns, scheme));
  EXPECT_EQ("x+1.-z"_ns, scheme);
  EXPECT_EQ(NS_OK, net_ExtractURLScheme("A:"_ns, scheme));
  EXPECT_EQ("a"_ns, scheme);

  for (const auto& invalid : {""_ns, "1x:"_ns, "a"_ns, "s p:"_ns,
                              "ab\0c:"_ns, "a\vb:"_ns, "a\xff:"_ns}) {
    EXPECT_EQ(NS_ERROR_MALFORMED_URI, net_ExtractURLScheme(invalid, scheme));
    EXPECT_EQ("a"_ns, scheme);
  }

  nsCString aliased("HtTp://host"_ns);
  EXPECT_EQ(NS_OK, net_ExtractURLScheme(aliased, aliased));
  EXPECT_EQ("http"_ns, aliased);
}

TEST(TestStandardURL, AbsoluteURLOverridesBase)
{
  EXPECT_TRUE(net_IsAbsoluteURL("https://example.org"_ns));
  EXPECT_TRUE(net_IsAbsoluteURL("\0\x1f A+1.-://"_ns));
  EXPECT_TRUE(net_IsAbsoluteURL("h\nt\rt\tp:\r/\n/"_ns));
  EXPECT_TRUE(net_IsAbsoluteURL("x://"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL(""_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("//example.org"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("about:blank"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("x:/"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("0x://"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("a_b://"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("a\0b://"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("a: / /"_ns));
  EXPECT_FALSE(net_IsAbsoluteURL("a:/\v/"_ns));
}

TEST(TestStandardURL, HostEndsInANumber)
{
  const char* numeric[] = {"0",           "example.09",   "example.42.", "0x",
                           "example.0X.", "example.0xfF", "4294967296"};
  const char* other[] = {"",     ".",           "example",    "42.example",
                         "42..", "example.0xg", "example.ff", "example.１２"};
  for (const char* host : numeric) {
    EXPECT_TRUE(net::IPv4Parser::EndsInANumber(nsCString(host))) << host;
  }
  for (const char* host : other) {
    EXPECT_FALSE(net::IPv4Parser::EndsInANumber(nsCString(host))) << host;
  }
}

TEST(TestStandardURL, NormalizeGood)
{
  nsCString result;
  const char* manual[] = {"0.0.0.0",
                          "0.0.0.0",
                          "0",
                          "0.0.0.0",
                          "000",
                          "0.0.0.0",
                          "0x00",
                          "0.0.0.0",
                          "10.20.100.200",
                          "10.20.100.200",
                          "255.255.255.255",
                          "255.255.255.255",
                          "0XFF.0xFF.0xff.0xFf",
                          "255.255.255.255",
                          "0x000ff.0X00FF.0x0ff.0xff",
                          "255.255.255.255",
                          "0x000fA.0X00FB.0x0fC.0xfD",
                          "250.251.252.253",
                          "0x000fE.0X00FF.0x0fC.0xfD",
                          "254.255.252.253",
                          "0x000fa.0x00fb.0x0fc.0xfd",
                          "250.251.252.253",
                          "0x000fe.0x00ff.0x0fc.0xfd",
                          "254.255.252.253",
                          "0377.0377.0377.0377",
                          "255.255.255.255",
                          "0000377.000377.00377.0377",
                          "255.255.255.255",
                          "65535",
                          "0.0.255.255",
                          "0xfFFf",
                          "0.0.255.255",
                          "0x00000ffff",
                          "0.0.255.255",
                          "0177777",
                          "0.0.255.255",
                          "000177777",
                          "0.0.255.255",
                          "0.13.65535",
                          "0.13.255.255",
                          "0.22.0xffff",
                          "0.22.255.255",
                          "0.123.0177777",
                          "0.123.255.255",
                          "65536",
                          "0.1.0.0",
                          "0200000",
                          "0.1.0.0",
                          "0x10000",
                          "0.1.0.0"};
  for (uint32_t i = 0; i < sizeof(manual) / sizeof(manual[0]); i += 2) {
    nsCString encHost(manual[i + 0]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    ASSERT_TRUE(result.Equals(manual[i + 1]));
  }

  // Make sure we're getting the numbers correctly interpreted:
  for (int i = 0; i < 256; i++) {
    nsCString encHost = nsPrintfCString("0x%x", i);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    ASSERT_TRUE(result.Equals(nsPrintfCString("0.0.0.%d", i)));

    encHost = nsPrintfCString("0%o", i);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    ASSERT_TRUE(result.Equals(nsPrintfCString("0.0.0.%d", i)));
  }

  // Some random numbers in the range, mixing hex, decimal, octal
  for (int i = 0; i < 8; i++) {
    int val[4] = {i * 11 + 13, i * 18 + 22, i * 4 + 28, i * 15 + 2};

    nsCString encHost =
        nsPrintfCString("%d.%d.%d.%d", val[0], val[1], val[2], val[3]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    ASSERT_TRUE(result.Equals(encHost));

    nsCString encHostM =
        nsPrintfCString("0x%x.0x%x.0x%x.0x%x", val[0], val[1], val[2], val[3]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHostM, result));
    ASSERT_TRUE(result.Equals(encHost));

    encHostM =
        nsPrintfCString("0%o.0%o.0%o.0%o", val[0], val[1], val[2], val[3]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHostM, result));
    ASSERT_TRUE(result.Equals(encHost));

    encHostM =
        nsPrintfCString("0x%x.%d.0%o.%d", val[0], val[1], val[2], val[3]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHostM, result));
    ASSERT_TRUE(result.Equals(encHost));

    encHostM =
        nsPrintfCString("%d.0%o.0%o.0x%x", val[0], val[1], val[2], val[3]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHostM, result));
    ASSERT_TRUE(result.Equals(encHost));

    encHostM =
        nsPrintfCString("0%o.0%o.0x%x.0x%x", val[0], val[1], val[2], val[3]);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHostM, result));
    ASSERT_TRUE(result.Equals(encHost));
  }
}

TEST(TestStandardURL, NormalizeBad)
{
  nsAutoCString result;
  const char* manual[] = {
      "x22.232.12.32", "122..12.32",    "122.12.32.12.32",   "122.12.32..",
      "122.12.xx.22",  "122.12.0xx.22", "0xx.12.01.22",      "12.12.02x.22",
      "1q.12.2.22",    "122.01f.02.22", "12a.01.02.22",      "12.01.02.20x1",
      "10x2.01.02.20", "0xx.01.02.20",  "10.x.02.20",        "10.00x2.02.20",
      "10.13.02x2.20", "10.x13.02.20",  "10.0x134def.02.20", "\0.2.2.2",
      "256.2.2.2",     "2.256.2.2",     "2.2.256.2",         "2.2.2.256",
      "2.2.-2.3",      "+2.2.2.3",      "13.0x2x2.2.3",      "0x2x2.13.2.3"};

  for (auto& i : manual) {
    nsCString encHost(i);
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost, result));
  }
}

TEST(TestStandardURL, From_test_standardurldotjs)
{
  // These are test (success and failure) cases from test_standardurl.js
  nsAutoCString result;

  const char* localIPv4s[] = {
      "127.0.0.1",
      "127.0.1",
      "127.1",
      "2130706433",
      "0177.00.00.01",
      "0177.00.01",
      "0177.01",
      "00000000000000000000000000177.0000000.0000000.0001",
      "000000177.0000001",
      "017700000001",
      "0x7f.0x00.0x00.0x01",
      "0x7f.0x01",
      "0x7f000001",
      "0x007f.0x0000.0x0000.0x0001",
      "000177.0.00000.0x0001",
      "127.0.0.1.",

      "0X7F.0X00.0X00.0X01",
      "0X7F.0X01",
      "0X7F000001",
      "0X007F.0X0000.0X0000.0X0001",
      "000177.0.00000.0X0001"};
  for (auto& localIPv4 : localIPv4s) {
    nsCString encHost(localIPv4);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    ASSERT_TRUE(result.EqualsLiteral("127.0.0.1"));
  }

  const char* nonIPv4s[] = {"0xfffffffff", "0x100000000",
                            "4294967296",  "1.2.0x10000",
                            "1.0x1000000", "256.0.0.1",
                            "1.256.1",     "-1.0.0.0",
                            "1.2.3.4.5",   "010000000000000000",
                            "2+3",         "0.0.0.-1",
                            "1.2.3.4..",   "1..2",
                            ".1.2.3.4",    ".127"};
  for (auto& nonIPv4 : nonIPv4s) {
    nsCString encHost(nonIPv4);
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost, result));
  }

  const char* oneOrNoDotsIPv4s[] = {"127", "127."};
  for (auto& localIPv4 : oneOrNoDotsIPv4s) {
    nsCString encHost(localIPv4);
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    ASSERT_TRUE(result.EqualsLiteral("0.0.0.127"));
  }
}

#define TEST_COUNT 10000

MOZ_GTEST_BENCH(TestStandardURL, DISABLED_Perf, [] {
  nsCOMPtr<nsIURI> url;
  ASSERT_EQ(NS_OK, NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                       .SetSpec("http://example.com"_ns)
                       .Finalize(url));

  nsAutoCString out;
  for (int i = TEST_COUNT; i; --i) {
    ASSERT_EQ(NS_MutateURI(url).SetSpec("http://example.com"_ns).Finalize(url),
              NS_OK);
    ASSERT_EQ(url->GetSpec(out), NS_OK);
    url->Resolve("foo.html?q=45"_ns, out);
    (void)NS_MutateURI(url).SetScheme("foo"_ns).Finalize(url);
    url->GetScheme(out);
    (void)NS_MutateURI(url).SetHost("www.yahoo.com"_ns).Finalize(url);
    url->GetHost(out);
    (void)NS_MutateURI(url)
        .SetPathQueryRef(nsLiteralCString(
            "/some-path/one-the-net/about.html?with-a-query#for-you"))
        .Finalize(url);
    url->GetPathQueryRef(out);
    (void)NS_MutateURI(url)
        .SetQuery(
            nsLiteralCString("a=b&d=c&what-ever-you-want-to-be-called=45"))
        .Finalize(url);
    url->GetQuery(out);
    (void)NS_MutateURI(url).SetRef("#some-book-mark"_ns).Finalize(url);
    url->GetRef(out);
  }
});

// Note the five calls in the loop, so divide by 100k
MOZ_GTEST_BENCH(TestStandardURL, DISABLED_NormalizePerf, [] {
  nsAutoCString result;
  for (int i = 0; i < 20000; i++) {
    nsAutoCString encHost("123.232.12.32");
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost, result));
    nsAutoCString encHost2("83.62.12.92");
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost2, result));
    nsAutoCString encHost3("8.7.6.5");
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost3, result));
    nsAutoCString encHost4("111.159.123.220");
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost4, result));
    nsAutoCString encHost5("1.160.204.200");
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(encHost5, result));
  }
});

// Bug 1394785 - ignore unstable test on OSX
#ifndef XP_MACOSX
// Note the five calls in the loop, so divide by 100k
MOZ_GTEST_BENCH(TestStandardURL, DISABLED_NormalizePerfFails, [] {
  nsAutoCString result;
  for (int i = 0; i < 20000; i++) {
    nsAutoCString encHost("123.292.12.32");
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost, result));
    nsAutoCString encHost2("83.62.12.0x13292");
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost2, result));
    nsAutoCString encHost3("8.7.6.0xhello");
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost3, result));
    nsAutoCString encHost4("111.159.notonmywatch.220");
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost4, result));
    nsAutoCString encHost5("1.160.204.20f");
    ASSERT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(encHost5, result));
  }
});
#endif

TEST(TestStandardURL, Mutator)
{
  nsAutoCString out;
  nsCOMPtr<nsIURI> uri;
  nsresult rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                    .SetSpec("http://example.com"_ns)
                    .Finalize(uri);
  ASSERT_EQ(rv, NS_OK);

  ASSERT_EQ(uri->GetSpec(out), NS_OK);
  ASSERT_TRUE(out == "http://example.com/"_ns);

  rv = NS_MutateURI(uri)
           .SetScheme("ftp"_ns)
           .SetHost("mozilla.org"_ns)
           .SetPathQueryRef("/path?query#ref"_ns)
           .Finalize(uri);
  ASSERT_EQ(rv, NS_OK);
  ASSERT_EQ(uri->GetSpec(out), NS_OK);
  ASSERT_TRUE(out == "ftp://mozilla.org/path?query#ref"_ns);

  nsCOMPtr<nsIURL> url;
  rv = NS_MutateURI(uri).SetScheme("https"_ns).Finalize(url);
  ASSERT_EQ(rv, NS_OK);
  ASSERT_EQ(url->GetSpec(out), NS_OK);
  ASSERT_TRUE(out == "https://mozilla.org/path?query#ref"_ns);
}

TEST(TestStandardURL, Deserialize_Bug1392739)
{
  mozilla::ipc::StandardURLParams standard_params;
  standard_params.urlType() = nsIStandardURL::URLTYPE_STANDARD;
  standard_params.spec().Truncate();
  standard_params.host() = mozilla::ipc::StandardURLSegment(4294967295, 1);

  mozilla::ipc::URIParams params(standard_params);

  nsCOMPtr<nsIURIMutator> mutator =
      do_CreateInstance(NS_STANDARDURLMUTATOR_CID);
  ASSERT_EQ(mutator->Deserialize(params), NS_ERROR_FAILURE);
}

TEST(TestStandardURL, Deserialize_Bug2027976)
{
  mozilla::ipc::StandardURLParams params;

  nsAutoCString evilSpec;
  evilSpec.AssignLiteral("http://127.0.0.1:8888/");
  for (int i = 0; i < 500; i++) {
    evilSpec.Append('x');
  }
  evilSpec.Append('/');

  uint32_t specLen = evilSpec.Length();
  uint32_t pathPos = specLen - 1;

  params.spec() = evilSpec;
  params.urlType() = nsIStandardURL::URLTYPE_AUTHORITY;
  params.port() = 8888;
  params.defaultPort() = 80;
  params.supportsFileURL() = false;
  params.isSubstituting() = false;

  params.scheme() = mozilla::ipc::StandardURLSegment(0, 4);
  params.authority() = mozilla::ipc::StandardURLSegment(7, 14);
  params.username() = mozilla::ipc::StandardURLSegment(0, -1);
  params.password() = mozilla::ipc::StandardURLSegment(0, -1);
  params.host() = mozilla::ipc::StandardURLSegment(7, 9);
  params.path() = mozilla::ipc::StandardURLSegment(pathPos, 1);
  params.filePath() = mozilla::ipc::StandardURLSegment(pathPos, 1);
  params.directory() = mozilla::ipc::StandardURLSegment(21, 1);
  params.baseName() = mozilla::ipc::StandardURLSegment(0, -1);
  params.extension() = mozilla::ipc::StandardURLSegment(0, -1);
  params.query() = mozilla::ipc::StandardURLSegment(0, -1);
  params.ref() = mozilla::ipc::StandardURLSegment(0, -1);

  mozilla::ipc::URIParams uriParams(params);

  nsCOMPtr<nsIURIMutator> mutator =
      do_CreateInstance(NS_STANDARDURLMUTATOR_CID);
  nsresult rv = mutator->Deserialize(uriParams);
  ASSERT_EQ(rv, NS_ERROR_FAILURE);
  if (NS_FAILED(rv)) {
    return;
  }
  // The following code should not normally be reachable.
  nsCOMPtr<nsIURI> uri;
  rv = mutator->Finalize(getter_AddRefs(uri));
  ASSERT_EQ(rv, NS_OK);
  nsAutoCString spec;
  uri->Resolve("foo"_ns, spec);
}

// Content processes don't reparse deserialized URIs.
class MOZ_RAII AutoDisableReparseDeserializedURI {
 public:
  AutoDisableReparseDeserializedURI()
      : mOld(mozilla::Preferences::GetBool(kPref)) {
    mozilla::Preferences::SetBool(kPref, false);
  }
  ~AutoDisableReparseDeserializedURI() {
    mozilla::Preferences::SetBool(kPref, mOld);
  }

 private:
  static constexpr const char* kPref = "network.ipc.reparse_deserialized_uri";
  bool mOld;
};

TEST(TestStandardURL, Deserialize_InvalidPunycodeASCIIHost)
{
  AutoDisableReparseDeserializedURI disableReparse;

  for (const auto& spec :
       {"http://xn--ab-j1t/x"_ns, "http://a.b.c.XN--pokxncvks/"_ns,
        "https://xn--ls8h=/"_ns, "https://xn--/"_ns}) {
    nsCOMPtr<nsIURI> uri;
    ASSERT_EQ(NS_OK, NS_NewURI(getter_AddRefs(uri), spec)) << spec.get();
    nsAutoCString expectedSpec;
    ASSERT_EQ(NS_OK, uri->GetSpec(expectedSpec));

    mozilla::ipc::URIParams params;
    mozilla::ipc::SerializeURI(uri, params);
    nsCOMPtr<nsIURI> ipcURI = mozilla::ipc::DeserializeURI(params);
    ASSERT_NE(nullptr, ipcURI.get()) << spec.get();
    nsAutoCString ipcSpec;
    ASSERT_EQ(NS_OK, ipcURI->GetSpec(ipcSpec));
    ASSERT_EQ(expectedSpec, ipcSpec);
    nsAutoCString displayHost;
    ASSERT_EQ(NS_OK, ipcURI->GetDisplayHost(displayHost));
    nsAutoCString host;
    ASSERT_EQ(NS_OK, uri->GetHost(host));
    ASSERT_EQ(host, displayHost);

    nsCOMPtr<nsISerializable> serializable = do_QueryInterface(uri);
    ASSERT_TRUE(serializable);
    nsAutoCString serialization;
    ASSERT_EQ(NS_OK, NS_SerializeToString(serializable, serialization));
    nsCOMPtr<nsISupports> deserialized;
    ASSERT_EQ(NS_OK,
              NS_DeserializeObject(serialization, getter_AddRefs(deserialized)))
        << spec.get();
    nsCOMPtr<nsIURI> readURI = do_QueryInterface(deserialized);
    ASSERT_TRUE(readURI);
    nsAutoCString readSpec;
    ASSERT_EQ(NS_OK, readURI->GetSpec(readSpec));
    ASSERT_EQ(expectedSpec, readSpec);
  }
}

TEST(TestStandardURL, Deserialize_IPv6Host)
{
  AutoDisableReparseDeserializedURI disableReparse;

  for (const auto& spec :
       {"http://[::1]/"_ns, "https://[2001:db8::1]:8080/x"_ns}) {
    nsCOMPtr<nsIURI> uri;
    ASSERT_EQ(NS_OK, NS_NewURI(getter_AddRefs(uri), spec)) << spec.get();
    mozilla::ipc::URIParams params;
    mozilla::ipc::SerializeURI(uri, params);
    nsCOMPtr<nsIURI> ipcURI = mozilla::ipc::DeserializeURI(params);
    ASSERT_NE(nullptr, ipcURI.get()) << spec.get();
    nsAutoCString ipcSpec;
    ASSERT_EQ(NS_OK, ipcURI->GetSpec(ipcSpec));
    ASSERT_EQ(spec, ipcSpec);
  }
}

TEST(TestStandardURL, Deserialize_PercentEncodedPunycodeHost)
{
  AutoDisableReparseDeserializedURI disableReparse;

  nsCOMPtr<nsIURI> uri;
  ASSERT_EQ(NS_OK, NS_NewURI(getter_AddRefs(uri), "http://xn--mnchen-3ya/"_ns));
  mozilla::ipc::URIParams params;
  mozilla::ipc::SerializeURI(uri, params);
  mozilla::ipc::StandardURLParams& standard = params.get_StandardURLParams();
  ASSERT_EQ(standard.spec(), "http://xn--mnchen-3ya/"_ns);

  // Craft a host that only becomes valid punycode once percent-decoded.
  standard.spec() = "http://xn--mnchen-3y%61/"_ns;
  const uint32_t hostEnd =
      standard.host().position() + standard.host().length();
  standard.host().length() += 2;
  standard.authority().length() += 2;
  for (auto* segment :
       {&standard.path(), &standard.filePath(), &standard.directory(),
        &standard.baseName(), &standard.extension(), &standard.query(),
        &standard.ref()}) {
    if (segment->length() >= 0 && segment->position() >= hostEnd) {
      segment->position() += 2;
    }
  }

  nsCOMPtr<nsIURIMutator> mutator =
      do_CreateInstance(NS_STANDARDURLMUTATOR_CID);
  ASSERT_EQ(mutator->Deserialize(params), NS_ERROR_FAILURE);
}

TEST(TestStandardURL, CorruptSerialization)
{
  auto spec = "http://user:pass@example.com/path/to/file.ext?query#hash"_ns;

  nsCOMPtr<nsIURI> uri;
  nsresult rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                    .SetSpec(spec)
                    .Finalize(uri);
  ASSERT_EQ(rv, NS_OK);

  nsAutoCString serialization;
  nsCOMPtr<nsISerializable> serializable = do_QueryInterface(uri);
  ASSERT_TRUE(serializable);

  // Check that the URL is normally serializable.
  ASSERT_EQ(NS_OK, NS_SerializeToString(serializable, serialization));
  nsCOMPtr<nsISupports> deserializedObject;
  ASSERT_EQ(NS_OK, NS_DeserializeObject(serialization,
                                        getter_AddRefs(deserializedObject)));

  nsAutoCString canonicalBin;
  (void)Base64Decode(serialization, canonicalBin);

// The spec serialization begins at byte 49
// If the implementation of nsStandardURL::Write changes, this test will need
// to be adjusted.
#define SPEC_OFFSET 49

  ASSERT_EQ(Substring(canonicalBin, SPEC_OFFSET, 7), "http://"_ns);

  nsAutoCString corruptedBin = canonicalBin;
  // change mScheme.mPos
  corruptedBin.BeginWriting()[SPEC_OFFSET + spec.Length()] = 1;
  (void)Base64Encode(corruptedBin, serialization);
  ASSERT_EQ(
      NS_ERROR_MALFORMED_URI,
      NS_DeserializeObject(serialization, getter_AddRefs(deserializedObject)));

  corruptedBin = canonicalBin;
  // change mScheme.mLen
  corruptedBin.BeginWriting()[SPEC_OFFSET + spec.Length() + 4] = 127;
  (void)Base64Encode(corruptedBin, serialization);
  ASSERT_EQ(
      NS_ERROR_MALFORMED_URI,
      NS_DeserializeObject(serialization, getter_AddRefs(deserializedObject)));
}

TEST(TestStandardURL, ParseIPv4Num)
{
  nsCString result;
  ASSERT_EQ(NS_OK, Test_NormalizeIPv4("0x.0x.0"_ns, result));
  EXPECT_EQ("0.0.0.0"_ns, result);

  // Inputs whose mathematical value exceeds 0xFFFFFFFF must be rejected,
  // even when they wrap modulo 2^64 back into the valid uint32_t range.
  // 18446744073709551616 == 2^64             => wraps to 0
  // 18446744075840258049 == 2^64 + 0x7F000001 => wraps to 127.0.0.1
  nsCString wrapResult;
  ASSERT_EQ(NS_ERROR_FAILURE,
            Test_NormalizeIPv4("18446744073709551616"_ns, wrapResult));
  ASSERT_EQ(NS_ERROR_FAILURE,
            Test_NormalizeIPv4("18446744075840258049"_ns, wrapResult));
}

TEST(TestStandardURL, NormalizeIPv4Output)
{
  nsCString result("before");
  EXPECT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4("1.0X."_ns, result));
  EXPECT_EQ("before"_ns, result);
  ASSERT_EQ(NS_OK, Test_NormalizeIPv4("0X.0377.65535."_ns, result));
  EXPECT_EQ("0.255.255.255"_ns, result);
  result.AssignLiteral("0xffffffff");
  ASSERT_EQ(NS_OK, Test_NormalizeIPv4(result, result));
  EXPECT_EQ("255.255.255.255"_ns, result);
}

TEST(TestStandardURL, IPv4NumberBounds)
{
  nsCString result;
  for (const auto& host :
       {"037777777777"_ns, "4294967295"_ns, "0xFf.0xff.255.255"_ns}) {
    ASSERT_EQ(NS_OK, Test_NormalizeIPv4(host, result));
    EXPECT_EQ("255.255.255.255"_ns, result);
  }
  for (const auto& host :
       {"040000000000"_ns, "0x100000000"_ns, "0x100.255.255.255"_ns}) {
    EXPECT_EQ(NS_ERROR_FAILURE, Test_NormalizeIPv4(host, result));
    EXPECT_EQ("255.255.255.255"_ns, result);
  }
}

TEST(TestStandardURL, DefaultHttpReasonPhrase)
{
  nsCString text;
  EXPECT_TRUE(net_GetDefaultStatusTextForCode(200, text));
  EXPECT_EQ(text, "OK"_ns);
  EXPECT_TRUE(net_GetDefaultStatusTextForCode(507, text));
  EXPECT_EQ(text, "Insufficient Storage "_ns);
  EXPECT_FALSE(net_GetDefaultStatusTextForCode(599, text));
  EXPECT_EQ(text, "No Reason Phrase"_ns);
  EXPECT_TRUE(net_GetDefaultStatusTextForCode(203, text));
  EXPECT_EQ(text, "Non Authoritative"_ns);
}

TEST(TestStandardURL, CoalescePath)
{
  auto testCoalescing = [](const char* input, const char* expected,
                           uint32_t lastSlash, uint32_t endOfBasename) {
    nsAutoCString buf(input);
    size_t normalizedLength = SIZE_MAX;
    auto resultCoalesceDirs =
        net_CoalesceDirs(buf.BeginWriting(), &normalizedLength);

    ASSERT_EQ(nsCString(buf.get()), nsCString(expected));

    // If the path does not begin with '/', it should return Nothing().
    if (input[0] == '/') {
      ASSERT_EQ(normalizedLength, strlen(expected));
      ASSERT_EQ(resultCoalesceDirs->first(), lastSlash);
      ASSERT_EQ(resultCoalesceDirs->second(), endOfBasename);
    } else {
      ASSERT_TRUE(resultCoalesceDirs == Nothing());
    }
  };

#ifndef DEBUG
  // invalid input
  testCoalescing("", "", -1, -1);
#endif
  // end of basename is the null character's index
  testCoalescing("/", "/", 0, 1);
  testCoalescing("/.", "/", 0, 1);
  testCoalescing("/..", "/", 0, 1);
  testCoalescing("/foo/foo1/.", "/foo/foo1/", 9, 10);
  testCoalescing("/foo/../foo1", "/foo1", 0, 5);
  testCoalescing("/foo/./foo1", "/foo/foo1", 4, 9);
  testCoalescing("/foo/foo1/..", "/foo/", 4, 5);

  // Bug 1890346
  testCoalescing("/..?/..", "/?/..", 0, 1);

  testCoalescing("/.?/..", "/?/..", 0, 1);
  testCoalescing("/./../?", "/?", 0, 1);
  testCoalescing("/.abc", "/.abc", 0, 5);
  testCoalescing("//", "//", 1, 2);
  testCoalescing("/../", "/", 0, 1);
  testCoalescing("/./", "/", 0, 1);
  testCoalescing("/.../", "/.../", 4, 5);

  // Bug 1873915
  testCoalescing("/hello/%2e%2e/foo", "/foo", 0, 4);
  testCoalescing("/hello/%2e%2E/foo", "/foo", 0, 4);
  testCoalescing("/hello/%2E%2e/foo", "/foo", 0, 4);
  testCoalescing("/hello/%2E%2E/foo", "/foo", 0, 4);
  testCoalescing("/hello/%2e./foo", "/foo", 0, 4);
  testCoalescing("/hello/.%2e/foo", "/foo", 0, 4);
  testCoalescing("/hello/%2E./foo", "/foo", 0, 4);
  testCoalescing("/hello/.%2E/foo", "/foo", 0, 4);
  testCoalescing("/hello/%2e%2E/%2e", "/", 0, 1);
  testCoalescing("/hello/%2e/%2e%2e", "/", 0, 1);
  testCoalescing("/hello/%2e%2E/%#", "/%#", 0, 2);
  testCoalescing("/hello/%2e%2E/%?", "/%?", 0, 2);
  testCoalescing("/hello/%2e", "/hello/", 6, 7);
  testCoalescing("/hello/%2E", "/hello/", 6, 7);
  testCoalescing("/hello/%2e/", "/hello/", 6, 7);
  testCoalescing("/hello/%2E/", "/hello/", 6, 7);
  testCoalescing("/hello/%2e.", "/", 0, 1);
  testCoalescing("/hello/.%2e", "/", 0, 1);
  testCoalescing("/hello/%2E.", "/", 0, 1);
  testCoalescing("/hello/.%2E", "/", 0, 1);
  testCoalescing("/hello/%2E%2e/%2e/./../.", "/", 0, 1);
  testCoalescing("/test/%2e%2e/dir/%2E%2e/file", "/file", 0, 5);

  // should not convert as a character is present
  testCoalescing("/hello/%2E%2ea", "/hello/%2E%2ea", 6, 14);
  testCoalescing("/hello/a%2E%2e", "/hello/a%2E%2e", 6, 14);
  testCoalescing("/hello/a%2E%2ea", "/hello/a%2E%2ea", 6, 15);

  // Encoded sequences followed by special characters
  testCoalescing("/foo/%2e%2e/%2e%23/file.txt", "/%2e%23/file.txt", 7, 16);
  testCoalescing("/foo/%2e%2e/%2e%3f/file.txt", "/%2e%3f/file.txt", 7, 16);

  // Query strings and fragments with encoded sequences
  testCoalescing("/query/%2e%2e/path?p=%2e", "/path?p=%2e", 0, 5);
  testCoalescing("/frag/%2e%2e/path#q=%2e", "/path#q=%2e", 0, 5);

  // 3 or more "%2e" repeating should not convert to "."
  testCoalescing("/hello/%2E%2e%2E", "/hello/%2E%2e%2E", 6, 16);
  testCoalescing("/hello/%2E%2e%2E%2e", "/hello/%2E%2e%2E%2e", 6, 19);
  testCoalescing("/hello/%2E%2e%2E%2e.", "/hello/%2E%2e%2E%2e.", 6, 20);

  // Relatively long inputs
  testCoalescing("/foo/bar/foo/bar/foo/bar/foo/bar/foo?query#frag",
                 "/foo/bar/foo/bar/foo/bar/foo/bar/foo?query#frag", 32, 36);

  testCoalescing("/coder/coder/edit/main/docs/./enterprise.md",
                 "/coder/coder/edit/main/docs/enterprise.md", 27, 41);

  testCoalescing("/long//%2E%2e/x/../leaf?q=/../#%2e", "/long/leaf?q=/../#%2e",
                 5, 10);
  testCoalescing("/a//%2e?x=/b", "/a//?x=/b", 3, 4);
  testCoalescing("/x%2fy/.%2E/.hidden#/.%2e", "/.hidden#/.%2e", 0, 8);

  // bug 1942820
  testCoalescing("/foo/bar/.%2e", "/foo/", 4, 5);
  testCoalescing("/foo/bar/..", "/foo/", 4, 5);
  testCoalescing("/foo/bar/%2e%2e", "/foo/", 4, 5);
  testCoalescing("/foo/bar/%2e%2e#frag", "/foo/#frag", 4, 5);
  testCoalescing("/foo/bar/%2e%2e?query", "/foo/?query", 4, 5);
}

TEST(TestStandardURL, bug1904582)
{
  auto spec = "x:///%2e%2e"_ns;

  nsCOMPtr<nsIURI> uri;
  nsresult rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                    .SetSpec(spec)
                    .Finalize(uri);
  ASSERT_TRUE(NS_SUCCEEDED(rv));
}

TEST(TestStandardURL, bug1911529)
{
  nsCOMPtr<nsIURI> uri;
  nsresult rv =
      NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
          .SetSpec(
              "https://github.com/coder/coder/edit/main/docs/./enterprise.md"_ns)
          .Finalize(uri);
  ASSERT_TRUE(NS_SUCCEEDED(rv));

  nsAutoCString out;
  ASSERT_EQ(uri->GetSpec(out), NS_OK);
  ASSERT_TRUE(out ==
              "https://github.com/coder/coder/edit/main/docs/enterprise.md"_ns);

  nsCOMPtr<nsIURI> uri2;
  rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
           .SetSpec(
               "https://github.com/coder/coder/edit/main/docs/enterprise.md"_ns)
           .Finalize(uri2);
  ASSERT_TRUE(NS_SUCCEEDED(rv));

  bool equals = false;
  ASSERT_EQ(uri->Equals(uri2, &equals), NS_OK);
  ASSERT_TRUE(equals);

  rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
           .SetSpec("https://domain.com/."_ns)
           .Finalize(uri);
  ASSERT_TRUE(NS_SUCCEEDED(rv));
  rv = NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
           .SetSpec("https://domain.com/"_ns)
           .Finalize(uri2);
  ASSERT_TRUE(NS_SUCCEEDED(rv));

  ASSERT_EQ(uri->Equals(uri2, &equals), NS_OK);
  ASSERT_TRUE(equals);
}

// The setters take nsACString, so nothing guarantees the bytes are UTF-8.
// SetQueryWithEncoding reaches nsSegmentEncoder with a non-null encoding,
// where invalid sequences must be replaced rather than treated as impossible.
TEST(TestStandardURL, NonUtf8QueryWithEncoding)
{
  nsCOMPtr<nsIURI> uri;
  ASSERT_EQ(NS_MutateURI(NS_STANDARDURLMUTATOR_CONTRACTID)
                .SetSpec("http://example.com/"_ns)
                .Finalize(uri),
            NS_OK);

  // A lone continuation byte, a truncated sequence and a byte that can never
  // appear in UTF-8 at all.
  nsAutoCString badQuery(
      "a\xA7"
      "b\xF9"
      "c\xFE");

  const auto* encoding = mozilla::Encoding::ForLabelNoReplacement(
      mozilla::MakeStringSpan("Shift_JIS"));
  ASSERT_TRUE(encoding);

  nsCOMPtr<nsIURI> out;
  ASSERT_EQ(
      NS_MutateURI(uri).SetQueryWithEncoding(badQuery, encoding).Finalize(out),
      NS_OK);

  nsAutoCString spec;
  ASSERT_EQ(out->GetSpec(spec), NS_OK);

  // Each invalid byte became U+FFFD, which Shift_JIS cannot represent, so it
  // is emitted as a numeric character reference and then percent-escaped.
  ASSERT_EQ(
      spec,
      "http://example.com/?a%26%2365533%3Bb%26%2365533%3Bc%26%2365533%3B"_ns);
}
