#include "chrome/common/ipc_message.h"
#include "gtest/gtest.h"
#include "mozilla/net/PHttpChannelParams.h"
#include "mozilla/net/rust_helper.h"
#include "nsHttp.h"
#include "nsHttpHeaderArray.h"
#include "nsHttpRequestHead.h"
#include "nsIPrefBranch.h"
#include "nsIPrefService.h"
#include "nsURLHelper.h"

namespace mozilla {
namespace net {

void AssertRoundTrips(const nsHttpResponseHead& aHead) {
  {
    // Assert it round-trips via IPC.
    UniquePtr<IPC::Message> msg(new IPC::Message(MSG_ROUTING_NONE, 0));
    IPC::MessageWriter writer(*msg);
    IPC::ParamTraits<nsHttpResponseHead>::Write(&writer, aHead);

    nsHttpResponseHead deserializedHead;
    IPC::MessageReader reader(*msg);
    bool res = IPC::ParamTraits<mozilla::net::nsHttpResponseHead>::Read(
        &reader, &deserializedHead);
    ASSERT_TRUE(res);
    ASSERT_EQ(aHead, deserializedHead);
  }

  {
    // Assert it round-trips through copy-ctor.
    nsHttpResponseHead copied(aHead);
    ASSERT_EQ(aHead, copied);
  }

  {
    // Assert it round-trips through operator=
    nsHttpResponseHead copied;
    copied = aHead;
    // It is important that the below statement cannot be
    // ASSERT_EQ(aHead, copied) to avoid potential lock-order inversion problem.
    // See Bug 1829445 for more details
    ASSERT_EQ(copied, aHead);
  }
}

TEST(TestHttpResponseHead, PartialResponseStart)
{
  nsCString partial;
  auto locate = [&](const nsACString& bytes) {
    return rust_net_locate_response_start(&bytes, &partial, false, false);
  };
  EXPECT_EQ(locate("junkHt"_ns), -1);
  EXPECT_EQ(partial, "Ht"_ns);
  EXPECT_EQ(locate("T"_ns), -1);
  EXPECT_EQ(partial, "HtT"_ns);
  EXPECT_EQ(locate("p/1.1"_ns), 4);
  EXPECT_EQ(partial, "HtTp/1."_ns);

  partial.AssignLiteral("Ht");
  EXPECT_EQ(locate("Xhttp/1."_ns), 1);
  EXPECT_TRUE(partial.IsEmpty());
}

TEST(TestHttpResponseHead, LegacyResponseStart)
{
  nsCString partial;
  auto locate = [&](const nsACString& bytes, bool probe, bool legacy) {
    auto offset =
        rust_net_locate_response_start(&bytes, &partial, probe, legacy);
    EXPECT_TRUE(partial.IsEmpty());
    return offset;
  };
  EXPECT_EQ(locate("\t ICY ok"_ns, false, true), 2);
  EXPECT_EQ(locate("\fICY ok"_ns, false, true), -1);
  EXPECT_EQ(locate("hTtP/3"_ns, false, true), 0);
  EXPECT_EQ(locate(" HTTP/2"_ns, false, false), -1);
  EXPECT_EQ(locate("junkHTTP/2"_ns, false, true), -1);
  EXPECT_EQ(locate("ICY "_ns, true, true), -1);
  EXPECT_EQ(locate("hTt"_ns, true, true), 0);
}

TEST(TestHttpResponseHead, CachedMetadataBoundaries)
{
  nsHttpResponseHead head;
  ASSERT_EQ(NS_OK, head.ParseCachedOriginalHeaders(""_ns));
  ASSERT_EQ(NS_ERROR_UNEXPECTED, head.ParseCachedHead(""_ns));
  ASSERT_EQ(NS_ERROR_UNEXPECTED,
            head.ParseCachedHead(
                "HTTP/1.1 200 OK\r\nContent-Length: 17\r\nunfinished"_ns));
  EXPECT_EQ(17, head.ContentLength());
  EXPECT_EQ(NS_OK, head.ParseCachedHead("HTTP/1.1 200 OK\r\n\0unused"_ns));
}

TEST(TestHttpResponseHead, CachedHeaderBatches)
{
  nsCString fields;
  for (uint32_t i = 0; i < 33; ++i) {
    fields.AppendLiteral("X-Field-");
    fields.AppendInt(i);
    fields.AppendLiteral(": present\r\n");
  }
  nsCString original(fields);
  original.AppendLiteral("bad name: ignored\r\nContent-Length: 99\r\npartial");
  nsHttpResponseHead head;
  ASSERT_EQ(NS_OK, head.ParseCachedOriginalHeaders(original));
  nsCString saved;
  head.FlattenNetworkOriginalHeaders(saved);
  EXPECT_EQ(saved, fields);

  nsCString effective("HTTP/1.1 200 OK\r\n");
  effective.Append(original);
  ASSERT_EQ(NS_ERROR_UNEXPECTED, head.ParseCachedHead(effective));
  EXPECT_EQ(99, head.ContentLength());
  nsCString last;
  ASSERT_EQ(NS_OK, head.GetHeader(nsHttp::ResolveAtom("X-Field-32"_ns), last));
  EXPECT_EQ(last, "present"_ns);
}

TEST(TestHttpResponseHead, FirstOriginalContentTypeOption)
{
  nsHttpResponseHead head;
  nsCString value("previous");
  EXPECT_FALSE(head.GetContentTypeOptionsHeader(value));
  EXPECT_TRUE(value.IsEmpty());
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("X-Content-Type-Options:"_ns));
  EXPECT_FALSE(head.GetContentTypeOptionsHeader(value));
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("X-Content-Type-Options: nosniff"_ns));
  EXPECT_TRUE(head.GetContentTypeOptionsHeader(value));
  EXPECT_TRUE(value.IsEmpty());

  nsHttpResponseHead other;
  ASSERT_EQ(NS_OK, other.ParseHeaderLine(
                       "X-Content-Type-Options: NoSnIfF \t, ignored"_ns));
  ASSERT_EQ(NS_OK, other.ParseHeaderLine("X-Content-Type-Options: later"_ns));
  EXPECT_TRUE(other.GetContentTypeOptionsHeader(value));
  EXPECT_EQ(value, "NoSnIfF"_ns);
}

TEST(HttpFields, RequestOriginAndPushKey)
{
  nsHttpRequestHead request;
  nsCString origin, key;
  request.SetOrigin("http"_ns, "[::1]"_ns, 0);
  request.Origin(origin);
  EXPECT_EQ(origin, "http://[::1]:0"_ns);
  request.SetOrigin("https"_ns, "Example.COM"_ns, -1);
  request.Origin(origin);
  EXPECT_EQ(origin, "https://Example.COM"_ns);

  OriginAttributes attrs;
  attrs.mUserContextId = 7;
  nsCString scheme("https"), host("Example.COM:443");
  CreatePushHashKey(scheme, host, attrs, UINT64_MAX, "/a%2Fb?q=1"_ns, origin,
                    key);
  EXPECT_EQ(origin, "https://example.com"_ns);
  EXPECT_EQ(
      key,
      "https://example.com/[^userContextId=7]/[http2.18446744073709551615]/a%2Fb?q=1"_ns);
  CreatePushHashKey(scheme, host, OriginAttributes(), 0, EmptyCString(), origin,
                    key);
  EXPECT_EQ(key, "https://example.com/[]/[http2.0]"_ns);
}

TEST(HttpFields, TransactionRequestFraming)
{
  nsHttpRequestHead request;
  request.SetRequestURI("/x"_ns);
  EXPECT_EQ(nsHttp::ConvertRequestHeadToString(request, false, false, false),
            "GET /x HTTP/1.1\r\n\r\n"_ns);
  request.SetMethod("PUT"_ns);
  ASSERT_EQ(NS_OK, request.SetHeader(nsHttp::Proxy_Authorization, "secret"_ns));
  EXPECT_EQ(nsHttp::ConvertRequestHeadToString(request, false, true, true),
            "PUT /x HTTP/1.1\r\nContent-Length: 0\r\n\r\n"_ns);
  ASSERT_EQ(NS_OK, request.ClearHeader(nsHttp::Content_Length));
  ASSERT_EQ(NS_OK, request.SetHeader(nsHttp::Transfer_Encoding, "chunked"_ns));
  EXPECT_EQ(nsHttp::ConvertRequestHeadToString(request, true, true, true),
            "PUT /x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n"_ns);
  EXPECT_EQ(nsHttp::ConvertRequestHeadToString(request, false, false, true),
            "PUT /x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"_ns);
}

TEST(TestHttpResponseHead, RequestMethodTransitions)
{
  nsHttpRequestHead request;
  request.SetMethod("REPORT"_ns);
  EXPECT_EQ(nsHttpRequestHead::kMethod_Custom, request.ParsedMethod());
  EXPECT_TRUE(request.IsSafeMethod());
  request.SetMethod("report"_ns);
  EXPECT_FALSE(request.IsSafeMethod());
  request.SetMethod("POST"_ns);
  EXPECT_TRUE(request.IsPost());
  EXPECT_FALSE(request.IsSafeMethod());
  request.SetMethod("GET"_ns);
  EXPECT_TRUE(request.IsGet());
  EXPECT_TRUE(request.IsSafeMethod());
}

TEST(TestHttpResponseHead, SerializeStartLines)
{
  nsHttpRequestHead request;
  request.SetMethod("GET"_ns);
  request.SetRequestURI("/path?x=1"_ns);
  request.SetVersion(HttpVersion::v1_1);
  nsCString output("prefix "_ns);
  request.Flatten(output);
  EXPECT_TRUE(output.EqualsLiteral("prefix GET /path?x=1 HTTP/1.1\r\n"));

  nsHttpResponseHead response;
  ASSERT_EQ(NS_OK, response.ParseStatusLine("HTTP/2 201 Created"_ns));
  ASSERT_EQ(NS_OK, response.ParseHeaderLine("X-Value: one"_ns));
  output.AssignLiteral("prefix ");
  response.Flatten(output, false);
  EXPECT_TRUE(
      output.EqualsLiteral("prefix HTTP/2 201 Created\r\nX-Value: one\r\n"));
  ASSERT_EQ(NS_OK, response.ParseStatusLine("legacy body"_ns));
  output.AssignLiteral("prefix ");
  response.Flatten(output, false);
  EXPECT_TRUE(output.EqualsLiteral("prefix "));
}

TEST(HttpFields, CachedResponseWireFormat)
{
  nsHttpResponseHead response;
  ASSERT_EQ(NS_OK, response.ParseStatusLine("HTTP/1.1 204 Nothing here"_ns));
  nsCString output("prefix ");
  response.Flatten(output, true);
  EXPECT_EQ(output, "prefix HTTP/1.1 204 Nothing here\r\n"_ns);
  ASSERT_EQ(NS_OK, response.ParseHeaderLine("Connection: close"_ns));
  ASSERT_EQ(NS_OK, response.ParseHeaderLine("x-Keep: value"_ns));
  output.Truncate();
  response.Flatten(output, true);
  EXPECT_EQ(output, "HTTP/1.1 204 Nothing here\r\nx-Keep: value\r\n"_ns);

  nsHttpResponseHead restored;
  ASSERT_EQ(NS_OK, restored.ParseCachedHead(output));
  nsCString roundTrip;
  restored.Flatten(roundTrip, true);
  EXPECT_EQ(output, roundTrip);
}

TEST(TestHttpResponseHead, DecimalPrefixOutputs)
{
  const char input[] = " +0042,suffix";
  const char* end = nullptr;
  int64_t value = -1;
  ASSERT_TRUE(nsHttp::ParseInt64(input, &end, &value));
  EXPECT_EQ(input + 6, end);
  EXPECT_EQ(42, value);
  EXPECT_FALSE(nsHttp::ParseInt64("-42", &end, &value));
  EXPECT_EQ(input + 6, end);
  EXPECT_EQ(42, value);
  EXPECT_TRUE(nsHttp::ParseInt64("-0", nullptr, &value));
  EXPECT_EQ(0, value);
  EXPECT_FALSE(nsHttp::ParseInt64(input, &value));
}

TEST(TestHttpResponseHead, MandatoryCacheValidation)
{
  nsHttpResponseHead head;
  ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 410 Gone"_ns));
  EXPECT_FALSE(head.MustValidate());
  ASSERT_EQ(NS_OK,
            head.ParseHeaderLine("Date: Mon, 20 May 2024 12:00:00 GMT"_ns));
  ASSERT_EQ(NS_OK,
            head.ParseHeaderLine("Expires: Mon, 20 May 2024 11:00:00 GMT"_ns));
  EXPECT_TRUE(head.MustValidate());
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Cache-Control: max-age=60"_ns));
  EXPECT_FALSE(head.MustValidate());
  ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 404 Missing"_ns));
  EXPECT_TRUE(head.MustValidate());
}

TEST(HttpFields, RequestHeaderBlockBoundaries)
{
  nsHttpRequestHead head;
  head.ParseHeaderSet(nullptr);
  char block[] = "aCcEpT: one \t\rBad Name: skip\r\nAccept: two\rHost: unfinished";
  head.ParseHeaderSet(block);
  block[8] = 'X';
  nsCString value;
  EXPECT_EQ(head.HeaderCount(), 1u);
  ASSERT_EQ(head.GetHeader(nsHttp::Accept, value), NS_OK);
  EXPECT_EQ(value, "one, two"_ns);
}

TEST(TestHttpResponseHead, LiveResponseFieldOwnership)
{
  nsHttpResponseHead head;
  ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 200 OK"_ns));
  nsAutoCString line("x-MiXeD:  first:value \t");
  ASSERT_EQ(NS_OK, head.ParseHeaderLine(line));
  line.BeginWriting()[10] = 'X';
  EXPECT_EQ(NS_OK, head.ParseHeaderLine("Bad Name: a\0b"_ns));
  EXPECT_EQ(NS_ERROR_DOM_INVALID_HEADER_VALUE,
            head.ParseHeaderLine("x-MiXeD: a\0b"_ns));
  nsCString output;
  head.Flatten(output, false);
  EXPECT_EQ(output, "HTTP/1.1 200 OK\r\nx-MiXeD: first:value\r\n"_ns);
}

TEST(TestHttpResponseHead, ParseHeaderLineOutputContract)
{
  nsAutoCString name, value;
  nsHttpAtom atom;
  ASSERT_EQ(NS_OK,
            nsHttpHeaderArray::ParseHeaderLine(
                "cAcHe-CoNtRoL:\t private:yes "_ns, &atom, &name, &value));
  EXPECT_TRUE(atom == nsHttp::Cache_Control);
  EXPECT_TRUE(name.EqualsLiteral("cAcHe-CoNtRoL"));
  EXPECT_TRUE(value.EqualsLiteral("private:yes"));
  EXPECT_EQ(NS_ERROR_FAILURE,
            nsHttpHeaderArray::ParseHeaderLine("Bad Name: ignored"_ns, &atom,
                                               &name, &value));
  EXPECT_TRUE(atom == nsHttp::Cache_Control);
  EXPECT_TRUE(name.EqualsLiteral("cAcHe-CoNtRoL"));
  EXPECT_TRUE(value.EqualsLiteral("private:yes"));
  EXPECT_EQ(NS_OK, nsHttpHeaderArray::ParseHeaderLine(
                       "Cache-Control:"_ns, nullptr, nullptr, nullptr));
}

TEST(TestHttpResponseHead, RepeatedLengthAndRangeTotal)
{
  nsHttpResponseHead head;
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Content-Length: 04, 04"_ns));
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Content-Length: 04"_ns));
  EXPECT_EQ(4, head.TotalEntitySize());
  EXPECT_EQ(NS_ERROR_CORRUPTED_CONTENT,
            head.ParseHeaderLine("Content-Length: 4"_ns));
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Content-Range: bytes 0-3/20"_ns));
  EXPECT_EQ(20, head.TotalEntitySize());
}

TEST(TestHttpResponseHead, Bug1636930)
{
  nsHttpResponseHead head;

  (void)head.ParseStatusLine("HTTP/1.1 200 OK"_ns);
  (void)head.ParseHeaderLine("content-type: text/plain"_ns);
  (void)head.ParseHeaderLine("etag: Just testing"_ns);
  (void)head.ParseHeaderLine("cache-control: max-age=99999"_ns);
  (void)head.ParseHeaderLine("accept-ranges: bytes"_ns);
  (void)head.ParseHeaderLine("content-length: 1408"_ns);
  (void)head.ParseHeaderLine("connection: close"_ns);
  (void)head.ParseHeaderLine("server: httpd.js"_ns);
  (void)head.ParseHeaderLine("date: Tue, 12 May 2020 09:24:23 GMT"_ns);

  AssertRoundTrips(head);
}

TEST(TestHttpResponseHead, bug1649807)
{
  nsHttpResponseHead head;

  (void)head.ParseStatusLine("HTTP/1.1 200 OK"_ns);
  (void)head.ParseHeaderLine("content-type: text/plain"_ns);
  (void)head.ParseHeaderLine("etag: Just testing"_ns);
  (void)head.ParseHeaderLine(
      "cache-control: public, max-age=31536000, immutable"_ns);
  (void)head.ParseHeaderLine("accept-ranges: bytes"_ns);
  (void)head.ParseHeaderLine("content-length: 1408"_ns);
  (void)head.ParseHeaderLine("connection: close"_ns);
  (void)head.ParseHeaderLine("server: httpd.js"_ns);
  (void)head.ParseHeaderLine("pragma: no-cache"_ns);
  (void)head.ParseHeaderLine("date: Tue, 12 May 2020 09:24:23 GMT"_ns);

  ASSERT_FALSE(head.NoCache())
  << "Cache-Control: immutable wins over Pragma: no-cache";
  AssertRoundTrips(head);
}

TEST(TestHttpResponseHead, bug1937766)
{
  nsHttpResponseHead head;

  (void)head.ParseStatusLine("HTTP/1.1 200 OK"_ns);
  (void)head.ParseHeaderLine("content-type: text/plain"_ns);
  (void)head.ParseHeaderLine("etag: Just testing"_ns);
  (void)head.ParseHeaderLine("cache-control: age=99999"_ns);
  (void)head.ParseHeaderLine("accept-ranges: bytes"_ns);
  (void)head.ParseHeaderLine("content-length: 1408"_ns);
  (void)head.ParseHeaderLine("connection: close"_ns);
  (void)head.ParseHeaderLine("server: httpd.js"_ns);
  (void)head.ParseHeaderLine("pragma: no-cache"_ns);
  (void)head.ParseHeaderLine("date: Tue, 12 May 2020 09:24:23 GMT"_ns);

  ASSERT_TRUE(head.NoCache())
  << "Pragma: no-cache wins over Cache-Control";
  AssertRoundTrips(head);
}

TEST(TestHttpResponseHead, bug1660200)
{
  nsHttpResponseHead head;

  (void)head.ParseStatusLine("HTTP/1.1 200 OK"_ns);
  (void)head.ParseHeaderLine("content-type: text/plain"_ns);
  (void)head.ParseHeaderLine("etag: Just testing"_ns);
  (void)head.ParseHeaderLine("cache-control: no-cache"_ns);
  (void)head.ParseHeaderLine("accept-ranges: bytes"_ns);
  (void)head.ParseHeaderLine("content-length: 1408"_ns);
  (void)head.ParseHeaderLine("connection: close"_ns);
  (void)head.ParseHeaderLine("server: httpd.js"_ns);
  (void)head.ParseHeaderLine("date: Tue, 12 May 2020 09:24:23 GMT"_ns);

  AssertRoundTrips(head);
}

TEST(TestHttpResponseHead, bug1687903)
{
  nsHttpResponseHead head;

  nsCOMPtr<nsIPrefBranch> prefs = do_GetService(NS_PREFSERVICE_CONTRACTID);

  nsresult expectation = NS_ERROR_PARSING_HTTP_STATUS_LINE;

  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 "_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 BLAH"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 1000 BOO"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 0200 BOO"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 60200 200"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 131072 HIOK"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 -200 OK"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 0x9 OK"_ns));
  ASSERT_EQ(expectation, head.ParseStatusLine("HTTP/1.1 C8 OK"_ns));
}

TEST(TestHttpResponseHead, atoms)
{
  // Test that the resolving the content-type atom returns the initial static
  ASSERT_EQ(nsHttp::Content_Type, nsHttp::ResolveAtom("content-type"_ns));
  // Check that they're case insensitive
  ASSERT_EQ(nsHttp::ResolveAtom("Content-Type"_ns),
            nsHttp::ResolveAtom("content-type"_ns));
  // This string literal should be the backing of the atom when resolved first
  auto header1 = "CustomHeaderXXX1"_ns;
  auto atom1 = nsHttp::ResolveAtom(header1);
  auto header2 = "customheaderxxx1"_ns;
  auto atom2 = nsHttp::ResolveAtom(header2);
  ASSERT_EQ(atom1, atom2);
  ASSERT_EQ(atom1.get(), atom2.get());
  // Check that we get the expected pointer back.
  ASSERT_EQ(atom2.get(), header1.get());
}

TEST(HttpFields, TokenAndValueByteRanges)
{
  const auto separators = "()<>@,;:\\\"/[]?={} "_ns;
  EXPECT_FALSE(nsHttp::IsValidToken(""_ns));
  EXPECT_TRUE(nsHttp::IsReasonableHeaderValue(""_ns));
  for (unsigned byte = 0; byte <= 255; ++byte) {
    nsAutoCString field("x");
    field.Append(static_cast<char>(byte));
    field.Append('z');
    bool validToken = byte > 32 && byte < 127 &&
                      separators.FindChar(static_cast<char>(byte)) == kNotFound;
    EXPECT_EQ(nsHttp::IsValidToken(field), validToken) << byte;
    EXPECT_EQ(nsHttp::IsReasonableHeaderValue(field),
              byte != 0 && byte != '\r' && byte != '\n') << byte;
  }
}

TEST(HttpFields, AppendWireFields)
{
  const nsCString name("X-Mixed"), empty, cookie("Set-Cookie");
  const nsCString value("raw\xFF", 4);
  HttpWireField fields[] = {{&name, &name, &empty},
                            {&cookie, &cookie, &value},
                            {&cookie, &cookie, &value}};
  nsCString block("prefix\r\n");
  rust_net_append_header_fields(&block, fields, 3, false, false, nullptr);
  EXPECT_EQ(
      block,
      "prefix\r\nX-Mixed: \r\nSet-Cookie: raw\xFF\r\nSet-Cookie: raw\xFF\r\n"_ns);
}

TEST(HttpFields, FlattenWithPruning)
{
  nsHttpHeaderArray headers;
  ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(nsHttp::Proxy_Authorization,
                                            "Proxy-Authorization"_ns,
                                            "secret"_ns, true));
  ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(nsHttp::Set_Cookie, "set-cookie"_ns,
                                            "token"_ns, true));
  ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(nsHttp::Accept, "aCcEpT"_ns,
                                            "text/plain"_ns, true));
  nsCString output("prefix");
  headers.Flatten(output, true, true);
  EXPECT_EQ(output, "prefixaCcEpT: text/plain\r\n"_ns);
  output.Truncate();
  headers.Flatten(output, true, false);
  EXPECT_EQ(output, "set-cookie: token\r\naCcEpT: text/plain\r\n"_ns);
  output.Truncate();
  headers.Flatten(output, false, true);
  EXPECT_EQ(output, "Proxy-Authorization: secret\r\naCcEpT: text/plain\r\n"_ns);
  output.Truncate();
  headers.FlattenOriginalHeader(output);
  EXPECT_EQ(
      output,
      "Proxy-Authorization: secret\r\nset-cookie: token\r\naCcEpT: text/plain\r\n"_ns);
}

TEST(HttpFields, FlattenOnlyTransientFields)
{
  nsHttpHeaderArray headers;
  ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(nsHttp::Accept, "Accept"_ns,
                                            EmptyCString(), true));
  ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(nsHttp::Connection, "cOnNeCtIoN"_ns,
                                            "close"_ns, true));
  nsCString output("prefix");
  headers.Flatten(output, false, true);
  EXPECT_EQ(output, "prefix"_ns);
  headers.Flatten(output, true, false);
  EXPECT_EQ(output, "prefixAccept: \r\ncOnNeCtIoN: close\r\n"_ns);
}

TEST(HttpFields, EditedResponseRetainsOriginal)
{
  for (bool overrideEmpty : {false, true}) {
    nsHttpHeaderArray headers;
    ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(nsHttp::Accept, "aCcEpT"_ns,
                                              "original"_ns, true));
    const auto variety = overrideEmpty ? nsHttpHeaderArray::eVarietyResponseOverride
                                       : nsHttpHeaderArray::eVarietyResponse;
    ASSERT_EQ(NS_OK, headers.SetHeader(nsHttp::Accept, ""_ns, false, variety));
    EXPECT_EQ(overrideEmpty, headers.HasHeader(nsHttp::Accept));
    if (overrideEmpty) {
      nsCString value;
      ASSERT_EQ(NS_OK, headers.GetHeader(nsHttp::Accept, value));
      EXPECT_TRUE(value.IsEmpty());
    }
    size_t visited = 0;
    ASSERT_EQ(NS_OK, headers.VisitHeaders(
                         nsHttpHeaderArray::eFilterResponseOriginal,
                         [&](const nsACString& name, const nsACString& value) {
                           EXPECT_EQ(name, "aCcEpT"_ns);
                           EXPECT_EQ(value, "original"_ns);
                           ++visited;
                           return NS_OK;
                         }));
    EXPECT_EQ(visited, 1u);
    nsCString original;
    headers.FlattenOriginalHeader(original);
    EXPECT_EQ(original, "aCcEpT: original\r\n"_ns);
  }
}

TEST(HttpFields, MergedHeaderValues)
{
  for (const auto* name : {"Set-Cookie", "WWW-Authenticate",
                           "Proxy-Authenticate", "Accept", "X-Frame-Options"}) {
    SCOPED_TRACE(name);
    nsHttpHeaderArray headers;
    const nsCString field(name);
    const auto atom = nsHttp::ResolveAtom(field);
    const nsCString empty;
    ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(atom, field, empty, true));
    ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(atom, field, "one"_ns, true));
    ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(atom, field, empty, true));
    ASSERT_EQ(NS_OK, headers.SetHeaderFromNet(atom, field, "two"_ns, true));
    nsCString merged;
    ASSERT_EQ(NS_OK, headers.GetHeader(atom, merged));
    if (atom == nsHttp::X_Frame_Options) {
      EXPECT_EQ(merged, ", one, , two"_ns);
    } else if (atom == nsHttp::Accept) {
      EXPECT_EQ(merged, "one, two"_ns);
    } else {
      EXPECT_EQ(merged, "one\ntwo"_ns);
    }

    nsCString original, expected;
    headers.FlattenOriginalHeader(original);
    for (auto value : {"", "one", "", "two"}) {
      expected.Append(field);
      expected.AppendLiteral(": ");
      expected.Append(value);
      expected.AppendLiteral("\r\n");
    }
    EXPECT_EQ(original, expected);
  }
}

TEST(HttpFields, AltSvcCacheKey)
{
  nsCString key;
  const nsCString https("https"), http("http"), host("example.com");
  const nsCString empty, container("^userContextId=7");
  rust_net_alt_svc_cache_key(&https, &host, -1, false, &empty, false, &key);
  EXPECT_EQ(key, "https:example.com:443:.::."_ns);
  rust_net_alt_svc_cache_key(&http, &host, -1, true, &container, true, &key);
  EXPECT_EQ(key, "http:example.com:80:P:^userContextId=7:3"_ns);
  rust_net_alt_svc_cache_key(&https, &host, 8443, false, &container, true,
                             &key);
  EXPECT_EQ(key, "https:example.com:8443:.:^userContextId=7:3"_ns);
}

TEST(HttpFields, AltSvcStorageRecord)
{
  const nsCString origin("origin.example"), alternate("alt.example");
  const nsCString user("alice"), protocol("h3"), suffix("^userContextId=7");
  const nsCString empty;
  nsCString output;
  AltSvcRecordFields fields{
      .origin_port = 443,
      .alternate_port = 8443,
      .expires_at = UINT32_MAX,
      .storage_epoch = -1,
      .https = true,
      .private_browsing = true,
      .validated = true,
      .mixed_scheme = false,
      .http3 = true,
  };
  rust_net_serialize_alt_svc(&fields, &origin, &alternate, &user, &protocol,
                             &suffix, &output);
  EXPECT_EQ(
      output,
      "https:origin.example:443:alt.example:8443:alice:y:4294967295:h3:y:-1:n:^userContextId=7:|n:y:"_ns);
  AltSvcRecordFields decoded{};
  nsCString decodedOrigin, decodedAlternate, decodedUser, decodedProtocol,
      decodedSuffix;
  ASSERT_TRUE(rust_net_read_alt_svc(&output, 99, &decoded, &decodedOrigin,
                                    &decodedAlternate, &decodedUser,
                                    &decodedProtocol, &decodedSuffix));
  EXPECT_EQ(decodedOrigin, origin);
  EXPECT_EQ(decodedAlternate, alternate);
  EXPECT_EQ(decodedUser, user);
  EXPECT_EQ(decodedProtocol, protocol);
  EXPECT_EQ(decodedSuffix, suffix);
  EXPECT_EQ(decoded.origin_port, 443);
  EXPECT_EQ(decoded.alternate_port, 8443);
  EXPECT_EQ(decoded.storage_epoch, -1);
  EXPECT_EQ(decoded.expires_at, 0u);  // Legacy reader uses signed ToInteger.
  EXPECT_TRUE(decoded.https && decoded.private_browsing && decoded.validated &&
              decoded.http3);
  EXPECT_FALSE(decoded.mixed_scheme);
  fields = {};
  fields.mixed_scheme = true;
  rust_net_serialize_alt_svc(&fields, &origin, &alternate, &empty, &empty,
                             &empty, &output);
  EXPECT_EQ(output,
            "http:origin.example:0:alt.example:0::n:0::n:0:y::|n:n:"_ns);
}

TEST(HttpFields, ParameterLists)
{
  const nsCString header(
      R"( , h3="exa\mple:8443"; desc="a\",;b"; ma="4\2", id=a:b;dur=a:b, )");
  nsAutoCString hostname, duration, description;
  auto alt = rust_net_alt_svc_alternative(&header, 0, 443, &hostname);
  ASSERT_EQ(alt.protocol_length, 0u);
  const auto first = alt.end + 1;
  alt = rust_net_alt_svc_alternative(&header, first, 443, &hostname);
  EXPECT_EQ(Substring(header, alt.protocol_start, alt.protocol_length),
            "h3"_ns);
  EXPECT_EQ(hostname, "example"_ns);
  EXPECT_TRUE(alt.valid_port);
  EXPECT_EQ(alt.port, 8443);
  EXPECT_EQ(alt.max_age, 42u);

  auto metric =
      rust_net_server_timing_metric(&header, first, &duration, &description);
  EXPECT_EQ(metric.end, alt.end);
  EXPECT_EQ(description, "a\",;b"_ns);
  metric = rust_net_server_timing_metric(&header, metric.end + 1, &duration,
                                         &description);
  EXPECT_EQ(duration, "a"_ns);
  alt = rust_net_alt_svc_alternative(&header, alt.end + 1, 443, &hostname);
  EXPECT_FALSE(alt.valid_port);
  EXPECT_EQ(alt.max_age, 86400u);
  alt = rust_net_alt_svc_alternative(&header, alt.end + 1, 443, &hostname);
  EXPECT_EQ(alt.protocol_length, 0u);
  EXPECT_EQ(alt.end, header.Length());
}

TEST(HttpFields, BoundedParameterList)
{
  const char bytes[] = R"(x;dur=v;desc="z")";
  const nsDependentCSubstring header(bytes, sizeof(bytes) - 2);
  nsAutoCString duration, description;
  auto metric =
      rust_net_server_timing_metric(&header, 0, &duration, &description);
  EXPECT_EQ(metric.end, header.Length());
  EXPECT_EQ(Substring(header, metric.name_start, metric.name_length), "x"_ns);
  EXPECT_EQ(duration, "v"_ns);
  EXPECT_TRUE(description.IsEmpty());
}

TEST(HttpFields, FindDelimitedToken)
{
  const char input[] = "tooFAST,Fastest;fAsT";
  EXPECT_EQ(nsHttp::FindToken(input, "FAST", ",;"), input + 16);
  EXPECT_EQ(nsHttp::FindToken(input, "FAST", ","), nullptr);
  EXPECT_EQ(nsHttp::FindToken(nullptr, "a", ","), nullptr);
  const char emptyField[] = "a,,b";
  EXPECT_EQ(nsHttp::FindToken(emptyField, "", ","), emptyField + 2);
}

TEST(TestHttpResponseHead, FreshnessPrecedence)
{
  nsHttpResponseHead head;
  uint32_t lifetime;
  ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 410 Gone"_ns));
  ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
  EXPECT_EQ(UINT32_MAX, lifetime);
  ASSERT_EQ(NS_OK,
            head.ParseHeaderLine("Date: Sun, 06 Nov 1994 08:49:37 GMT"_ns));
  ASSERT_EQ(NS_OK,
            head.ParseHeaderLine("Expires: Sun, 06 Nov 1994 08:50:37 GMT"_ns));
  ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
  EXPECT_EQ(60u, lifetime);
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Cache-Control: max-age=0"_ns));
  ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
  EXPECT_EQ(0u, lifetime);
}

TEST(TestHttpResponseHead, RedirectHeuristicFreshness)
{
  nsHttpResponseHead head;
  uint32_t lifetime;
  ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 302 Found"_ns));
  ASSERT_EQ(NS_OK,
            head.ParseHeaderLine("Date: Sun, 06 Nov 1994 08:49:37 GMT"_ns));
  ASSERT_EQ(NS_OK, head.ParseHeaderLine(
                       "Last-Modified: Sat, 06 Nov 1993 08:49:37 GMT"_ns));
  ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
  EXPECT_EQ(0u, lifetime);
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Cache-Control: private"_ns));
  ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
  EXPECT_EQ(7u * 24 * 60 * 60, lifetime);
}

TEST(TestHttpResponseHead, CacheAgeAndStaleWindow)
{
  nsHttpResponseHead head;
  uint32_t age;
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Age: 50"_ns));
  ASSERT_EQ(NS_OK, head.ComputeCurrentAge(100, 110, &age));
  EXPECT_EQ(50u, age);
  ASSERT_EQ(NS_OK, head.ComputeCurrentAge(100, 90, &age));
  EXPECT_EQ(60u, age);
  EXPECT_FALSE(head.StaleWhileRevalidate(100, 100));
  ASSERT_EQ(NS_OK,
            head.ParseHeaderLine("Cache-Control: stale-while-revalidate=5"_ns));
  EXPECT_TRUE(head.StaleWhileRevalidate(105, 100));
  EXPECT_FALSE(head.StaleWhileRevalidate(106, 100));
  EXPECT_TRUE(head.StaleWhileRevalidate(UINT32_MAX, UINT32_MAX - 1));
  EXPECT_FALSE(head.StaleWhileRevalidate(1, 0));
}

TEST(TestHttpResponseHead, AgeFieldPrefixes)
{
  const auto check = [](const nsACString& line, uint32_t expected) {
    nsHttpResponseHead head;
    ASSERT_EQ(NS_OK, head.ParseHeaderLine(line));
    uint32_t age;
    ASSERT_EQ(NS_OK, head.ComputeCurrentAge(100, 100, &age));
    EXPECT_EQ(expected, age);
  };
  check("Age: +0042, 8"_ns, 42);
  check("Age: -1"_ns, UINT32_MAX);
  check("Age: missing"_ns, 0);
  check("Age:"_ns, 0);
}

TEST(TestHttpResponseHead, StatusLineCompatibility)
{
  nsHttpResponseHead head;
  const auto check = [&](const nsACString& line, HttpVersion version,
                         uint16_t status, const nsACString& reason) {
    ASSERT_EQ(NS_OK, head.ParseStatusLine(line));
    EXPECT_EQ(version, head.Version());
    EXPECT_EQ(status, head.Status());
    nsAutoCString text;
    head.StatusText(text);
    EXPECT_EQ(reason, text);
  };
  check("iCy 7 Stream"_ns, HttpVersion::v1_0, 7, "Stream"_ns);
  check("HTTP/01.002  \t09\tReason  "_ns, HttpVersion::v1_1, 9, "Reason  "_ns);
  check("HTTP/2 204"_ns, HttpVersion::v2_0, 204, "Reason  "_ns);
  check("HTTP/3 999 x\0y"_ns, HttpVersion::v3_0, 999, "x\0y"_ns);
  check("HTTP/4294967296 201 Created"_ns, HttpVersion::v1_0, 201, "Created"_ns);
  check("HTTP_X 404 Ignored"_ns, HttpVersion::v0_9, 200, "OK"_ns);
  check("HTTP/1.1"_ns, HttpVersion::v1_1, 200, "OK"_ns);
}

TEST(TestHttpResponseHead, InvalidStatusRetainsCodeAndReason)
{
  nsHttpResponseHead head;
  ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 202 previous"_ns));
  for (const auto& line : {"HTTP/2 0000", "HTTP/2 20x", "HTTP/2  "}) {
    EXPECT_EQ(NS_ERROR_PARSING_HTTP_STATUS_LINE,
              head.ParseStatusLine(nsDependentCString(line)));
    EXPECT_EQ(HttpVersion::v2_0, head.Version());
    EXPECT_EQ(202u, head.Status());
    nsAutoCString reason;
    head.StatusText(reason);
    EXPECT_EQ("previous"_ns, reason);
  }
}

TEST(ContentTypeParsing, CommentHandling1)
{
  bool dummy;
  const nsAutoCString val("text/html;charset=gbk(");
  nsCString contentType;
  nsCString contentCharset;

  net_ParseContentType(val, contentType, contentCharset, &dummy);

  ASSERT_TRUE(contentType.EqualsLiteral("text/html"));
  ASSERT_TRUE(contentCharset.EqualsLiteral("gbk("));
}

TEST(ContentTypeParsing, CommentHandling2)
{
  bool dummy;
  const nsAutoCString val("text/html;x=(;charset=gbk");
  nsCString contentType;
  nsCString contentCharset;

  net_ParseContentType(val, contentType, contentCharset, &dummy);

  ASSERT_TRUE(contentType.EqualsLiteral("text/html"));
  ASSERT_TRUE(contentCharset.EqualsLiteral("gbk"));
}

TEST(ContentTypeParsing, CommentHandling3)
{
  bool dummy;
  const nsAutoCString val("text/html;test=test;(;charset=gbk");
  nsCString contentType;
  nsCString contentCharset;

  net_ParseContentType(val, contentType, contentCharset, &dummy);

  ASSERT_TRUE(contentType.EqualsLiteral("text/html"));
  ASSERT_TRUE(contentCharset.EqualsLiteral("gbk"));
}

TEST(ContentTypeParsing, ResponseCharsetSourceRange)
{
  auto header = "TEXT/plain;charset=first; CHARSET=\"a\\\",;b\", text/plain"_ns;
  nsCString type("Text/Plain"), charset("old");
  bool hadCharset;
  int32_t start = -1, end = -1;
  net_ParseContentType(header, type, charset, &hadCharset, &start, &end);
  EXPECT_TRUE(hadCharset);
  EXPECT_EQ(type, "Text/Plain"_ns);
  EXPECT_EQ(charset, "a\",;b"_ns);
  ASSERT_GE(start, 0);
  ASSERT_GE(end, start);
  ASSERT_LE(uint32_t(end), header.Length());
  EXPECT_EQ(Substring(header, start, end - start), "; CHARSET=\"a\\\",;b\""_ns);

  net_ParseContentType("junk, */*"_ns, type, charset, &hadCharset, &start, &end);
  EXPECT_FALSE(hadCharset);
  EXPECT_EQ(type, "Text/Plain"_ns);
  EXPECT_EQ(charset, "a\",;b"_ns);
  EXPECT_EQ(start, header.Find("; CHARSET"));
  EXPECT_EQ(end, header.Find(", text/plain"));
}

TEST(ContentTypeParsing, ResponseTypeChangeClearsCharset)
{
  nsCString type, charset;
  bool hadCharset;
  int32_t start, end;
  auto header = "text/html;charset=utf-8, APPLICATION/XML;x=1"_ns;
  net_ParseContentType(header, type, charset, &hadCharset, &start, &end);
  EXPECT_EQ(type, "application/xml"_ns);
  EXPECT_TRUE(hadCharset);
  EXPECT_TRUE(charset.IsEmpty());
  EXPECT_EQ(start, header.Find(";x=1"));
  EXPECT_EQ(start, end);
}

TEST(ContentTypeParsing, StrictRequestList)
{
  nsCString type, charset;
  bool hadCharset;
  net_ParseRequestContentType("TEXT/PLAIN; charset=\"a,b\""_ns, type, charset,
                              &hadCharset);
  EXPECT_TRUE(hadCharset);
  EXPECT_EQ(type, "text/plain"_ns);
  EXPECT_EQ(charset, "a,b"_ns);
  net_ParseRequestContentType("text/plain, text/html"_ns, type, charset,
                              &hadCharset);
  EXPECT_FALSE(hadCharset);
  EXPECT_TRUE(type.IsEmpty());
  EXPECT_TRUE(charset.IsEmpty());
}

TEST(TestHttpResponseHead, MoveConstructor)
{
  // Construct an initial response head
  nsHttpResponseHead originalHead;
  (void)originalHead.ParseStatusLine("HTTP/1.1 200 OK"_ns);
  (void)originalHead.ParseHeaderLine("content-type: text/plain"_ns);
  (void)originalHead.ParseHeaderLine("content-length: 1408"_ns);

  // Move construct a new object from the initial one
  nsHttpResponseHead movedHead(std::move(originalHead));

  // Ensure the moved head retains the original status
  ASSERT_EQ(movedHead.Status(), 200);
  nsCString value;
  ASSERT_EQ(movedHead.GetHeader(nsHttp::Content_Type, value), NS_OK);
  ASSERT_EQ(value, "text/plain"_ns);
  ASSERT_EQ(movedHead.GetHeader(nsHttp::Content_Length, value), NS_OK);
  ASSERT_EQ(value, "1408"_ns);

  // Check original object is in an unspecified state
  ASSERT_EQ(originalHead.GetHeader(nsHttp::Content_Type, value),
            NS_ERROR_NOT_AVAILABLE);
  ASSERT_FALSE(originalHead.HasHeader(nsHttp::Content_Type));
  ASSERT_FALSE(originalHead.HasHeader(nsHttp::Content_Length));
}

TEST(TestHttpResponseHead, MultipleCacheControl)
{
  nsHttpResponseHead originalHead;
  (void)originalHead.ParseStatusLine("HTTP/1.1 200 OK"_ns);
  (void)originalHead.ParseHeaderLine("content-type: text/plain"_ns);
  (void)originalHead.ParseHeaderLine("content-length: 1408"_ns);
  (void)originalHead.ParseHeaderLine("cache-control: no-cache"_ns);
  (void)originalHead.ParseHeaderLine("cache-control: no-store"_ns);

  ASSERT_EQ(originalHead.NoStore(), true);
  ASSERT_EQ(originalHead.NoCache(), true);
}

TEST(TestHttpResponseHead, ContentTypePreservedOn304)
{
  nsHttpResponseHead original200Head;
  (void)original200Head.ParseStatusLine("HTTP/1.0 200 OK"_ns);
  (void)original200Head.ParseHeaderLine(
      "Server: SimpleHTTP/0.6 Python/3.13.7"_ns);
  (void)original200Head.ParseHeaderLine(
      "Date: Mon, 08 Dec 2025 08:22:42 GMT"_ns);
  (void)original200Head.ParseHeaderLine("Content-type: application/xml"_ns);
  (void)original200Head.ParseHeaderLine("Content-Length: 185"_ns);
  (void)original200Head.ParseHeaderLine(
      "Last-Modified: Mon, 08 Dec 2025 08:16:37 GMT"_ns);
  (void)original200Head.ParseHeaderLine("Content-Type: text/plain"_ns);
  (void)original200Head.ParseHeaderLine("X-Content-Type-Options: nosniff"_ns);

  nsCString headerValue;
  ASSERT_EQ(original200Head.GetHeader(nsHttp::Content_Type, headerValue),
            NS_OK);
  ASSERT_EQ(headerValue, "application/xml,text/plain"_ns);

  nsCString contentType200;
  original200Head.ContentType(contentType200);
  ASSERT_EQ(contentType200, "text/plain"_ns);

  nsAutoCString flattenedHead;
  original200Head.Flatten(flattenedHead, true);

  nsAutoCString flattenedOriginal;
  original200Head.FlattenNetworkOriginalHeaders(flattenedOriginal);

  nsHttpResponseHead cachedResponseHead;
  nsresult rv;

  // Simlar to nsHttp::GetHttpResponseHeadFromCacheEntry
  rv = cachedResponseHead.ParseCachedOriginalHeaders(flattenedOriginal);
  ASSERT_EQ(rv, NS_OK);

  rv = cachedResponseHead.ParseCachedHead(flattenedHead);
  ASSERT_EQ(rv, NS_OK);

  nsCString cachedContentType;
  cachedResponseHead.ContentType(cachedContentType);
  ASSERT_EQ(cachedContentType, "text/plain"_ns);

  nsHttpResponseHead response304Head;
  (void)response304Head.ParseStatusLine("HTTP/1.0 304 Not Modified"_ns);
  (void)response304Head.ParseHeaderLine(
      "Date: Mon, 08 Dec 2025 08:23:00 GMT"_ns);
  cachedResponseHead.UpdateHeaders(&response304Head);

  nsCString contentTypeAfter304;
  cachedResponseHead.ContentType(contentTypeAfter304);
  ASSERT_EQ(contentTypeAfter304, "text/plain"_ns);
  ASSERT_EQ(contentType200, contentTypeAfter304);
}

TEST(TestHttpResponseHead, LastModifiedDateFormats)
{
  for (const auto& line : {"Last-Modified: Sun, 06 Nov 1994 08:49:37 GMT"_ns,
                           "Last-Modified: Sunday, 06-Nov-94 08:49:37 GMT"_ns,
                           "Last-Modified: Sun Nov  6 08:49:37 1994"_ns}) {
    nsHttpResponseHead head;
    ASSERT_EQ(NS_OK, head.ParseHeaderLine(line));
    uint32_t value = 0;
    ASSERT_EQ(NS_OK, head.GetLastModifiedValue(&value));
    EXPECT_EQ(784111777u, value);
  }
  nsHttpResponseHead head;
  uint32_t value = 123;
  EXPECT_EQ(NS_ERROR_NOT_AVAILABLE, head.GetLastModifiedValue(&value));
  ASSERT_EQ(NS_OK, head.ParseHeaderLine("Last-Modified: unknown"_ns));
  EXPECT_EQ(NS_ERROR_NOT_AVAILABLE, head.GetLastModifiedValue(&value));
  EXPECT_EQ(123u, value);
}

TEST(TestHttpResponseHead, ExpiresDateFallback)
{
  for (const auto& line :
       {"Expires: unknown"_ns, "Expires: Wed, 31 Dec 1969 23:59:59 GMT"_ns}) {
    nsHttpResponseHead head;
    ASSERT_EQ(NS_OK, head.ParseStatusLine("HTTP/1.1 410 Gone"_ns));
    ASSERT_EQ(NS_OK,
              head.ParseHeaderLine("Date: Thu, 01 Jan 1970 00:00:00 GMT"_ns));
    uint32_t lifetime = 0;
    ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
    EXPECT_EQ(UINT32_MAX, lifetime);
    ASSERT_EQ(NS_OK, head.ParseHeaderLine(line));
    ASSERT_EQ(NS_OK, head.ComputeFreshnessLifetime(&lifetime));
    EXPECT_EQ(0u, lifetime);
  }
}

TEST(TestHttpResponseHead, RevalidationHeaderUpdates)
{
  nsHttpResponseHead cached, validation;
  ASSERT_EQ(NS_OK, cached.ParseHeaderLine("Content-Length: 123"_ns));
  ASSERT_EQ(NS_OK, cached.ParseHeaderLine("ETag: original"_ns));
  ASSERT_EQ(NS_OK, cached.ParseHeaderLine("Cache-Control: public"_ns));
  ASSERT_EQ(NS_OK, validation.ParseStatusLine("HTTP/1.1 304 Not Modified"_ns));
  ASSERT_EQ(NS_OK, validation.ParseHeaderLine("content-length: 0"_ns));
  ASSERT_EQ(NS_OK, validation.ParseHeaderLine("eTAG: replacement"_ns));
  ASSERT_EQ(NS_OK, validation.ParseHeaderLine("Connection: close"_ns));
  ASSERT_EQ(NS_OK, validation.ParseHeaderLine("cache-control: private"_ns));
  ASSERT_EQ(NS_OK, validation.ParseHeaderLine("Vary: Accept"_ns));
  ASSERT_EQ(NS_OK, validation.ParseHeaderLine("Vary: Cookie"_ns));

  cached.UpdateHeaders(&validation);
  nsCString value;
  ASSERT_EQ(NS_OK, cached.GetHeader(nsHttp::Content_Length, value));
  EXPECT_EQ(value, "123"_ns);
  ASSERT_EQ(NS_OK, cached.GetHeader(nsHttp::ETag, value));
  EXPECT_EQ(value, "original"_ns);
  EXPECT_FALSE(cached.HasHeader(nsHttp::Connection));
  EXPECT_TRUE(cached.Private());
  EXPECT_FALSE(cached.Public());
  ASSERT_EQ(NS_OK, cached.GetHeader(nsHttp::Vary, value));
  EXPECT_EQ(value, "Accept, Cookie"_ns);
}

TEST(TestHttpResponseHead, ParseCachedHead)
{
  nsAutoCString flattenedOriginal(
      "Server: SimpleHTTP/0.6 Python/3.13.7\r\n"
      "Date: Mon, 08 Dec 2025 08:22:42 GMT\r\n"
      "Content-type: application/xml\r\n"
      "Content-Length: 185\r\n"
      "Last-Modified: Mon, 08 Dec 2025 08:16:37 GMT\r\n"
      "Content-Type: text/plain\r\n"
      "X-Content-Type-Options: nosniff\r\n");

  // Incorrectly parsed content type.
  nsAutoCString flattenedHead(
      "HTTP/1.0 200 OK\r\n"
      "Server: SimpleHTTP/0.6 Python/3.13.7\r\n"
      "Date: Mon, 08 Dec 2025 08:22:42 GMT\r\n"
      "Content-type: application/xml\r\n"
      "Content-Length: 185\r\n"
      "Last-Modified: Mon, 08 Dec 2025 08:16:37 GMT\r\n"
      "X-Content-Type-Options: nosniff\r\n");

  nsHttpResponseHead cachedResponseHead;
  nsresult rv;

  rv = cachedResponseHead.ParseCachedOriginalHeaders(flattenedOriginal);
  ASSERT_EQ(rv, NS_OK);

  rv = cachedResponseHead.ParseCachedHead(flattenedHead);
  ASSERT_EQ(rv, NS_OK);

  nsCString cachedContentType;
  cachedResponseHead.ContentType(cachedContentType);
  ASSERT_EQ(cachedContentType, "text/plain"_ns);
}

}  // namespace net
}  // namespace mozilla
