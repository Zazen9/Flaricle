# Flaricle migration plan

Flaricle will use Rust for fork-owned implementation wherever the browser can support it, TypeScript for code that needs JavaScript runtime semantics, and Gecko as its web and extension platform. The first milestone is a reproducible desktop baseline. The first implementation milestone is one replaceable module with an unchanged public contract and measured whole-browser behavior.

## What counts as migration

At fork point `75dd3802a34c`, Git tracks 164,142 files ending in `.js`, `.mjs`, `.cjs`, or `.jsx`. Of those, 70,690 are under `js/` and 64,308 under `testing/`. The tree also tracks 16,109 Rust files. These are filename counts. They include imported programs, generated sources, and tests whose input is JavaScript syntax. Use production behavior and ownership to define the backlog.

| Source and ownership | Preferred treatment | Condition for completion |
| --- | --- | --- |
| Fork-owned native logic and data-oriented browser services | Implement in Rust, using an existing Gecko interface where available | Callers pass the same contract tests, with bounded copying and compatible threading |
| Browser UI and privileged scripts | Move computation into Rust when a coarse call is viable. Author DOM and event orchestration in TypeScript | The packaged browser loads the same runtime URLs and preserves observable timing |
| Upstream-maintained browser modules | Track each Rust or TS candidate. Use incremental JSDoc checking during the transition | Each migrated module has an owner for rebases, fixes, and tests |
| Third-party crates, libraries, and JS packages | Prefer an upstream Rust implementation or a maintained replacement after comparison. Pin imported versions | Reproducible vendoring, license records, update owner, platform coverage, and parity tests |
| Generators, build tools, and test harnesses | Change the generator first. Evaluate Rust for standalone tools. Keep Mach as the build entry point | Identical generated contracts and successful clean, incremental, and packaged builds |
| Web content, installed add-ons, conformance inputs, and engine syntax tests | Execute JavaScript as supplied. Preserve original fixture bytes when syntax or source positions are under test | Unmodified programs pass on the fork. Newly authored test drivers can use TS |

Build an inventory by shipped package and module. Record ownership, language, reverse dependencies, process and thread, public interface, upstream churn, relevant suites, and baseline profile. Give every candidate a disposition, including a reason and a condition for reconsidering deferred ports. Count migrated modules and the remaining eligible production code separately from vendored code and fixtures.

## Keeping pace with Mozilla

`main` mirrors Mozilla Firefox. `upstream` points to Mozilla and `origin` points to the Flaricle fork. Keep fork-specific commits on `Flaricle`. From the development checkout, refresh the baseline with the following commands while `main` is free in all worktrees. Both updates require a fast-forward. If either command fails, inspect the divergence before proceeding.

```sh
git fetch --no-tags upstream refs/heads/main:refs/heads/main &&
  git push origin refs/remotes/upstream/main:refs/heads/main
```

Use `git log --oneline Flaricle..main` to list incoming commits and `git diff --stat Flaricle...main` to see the upstream files changed since the common ancestor. Reverse the operands in the three-dot diff to inspect the fork's changes. For a migrated module, keep a mapping from the original upstream paths and interfaces to the replacement and its contract tests. Review upstream commits touching those paths even when Git reports a clean merge.

Make all fork changes directly on `Flaricle`, including documentation, implementation, and upstream adaptations. When integrating a selected upstream revision, merge its exact SHA on `Flaricle`, adapt behavior for replaced modules, and record the upstream commit and regression test for each manual port. Run the affected suites and compare against a build of that same upstream SHA. Preserve merge ancestry so the next comparison starts at the last integrated revision.

## Migrated operations

The URL host classifier `IPv4Parser::EndsInANumber` calls `rust_net_host_ends_in_number` in the existing networking Rust helper. It borrows the host bytes and examines the last label to decide whether the caller should attempt IPv4 parsing. Numeric conversion and normalization remain the responsibility of `NormalizeIPv4`. When integrating changes to Mozilla's classifier, compare them with the Rust implementation and run `./mach gtest TestStandardURL.HostEndsInANumber` plus `./mach test netwerk/test/unit/test_standardurl.js`.

The base-URI override check in `net_IsAbsoluteURL` maps to `rust_net_is_absolute_url`. The helper reads the borrowed URL bytes up to the authority prefix in one call. It accepts CR, LF and tab inside that prefix and skips other C0 bytes and space only at the start. Run `./mach gtest TestStandardURL.AbsoluteURLOverridesBase` and the standard URL xpcshell suite after upstream URL parser changes.

Scheme extraction in `net_ExtractURLScheme` shares the Rust prefix parser with the base-URI check. It strips embedded tabs and newlines, returns the lowercase scheme, and preserves the previous output on malformed input. The C++ adapter supports callers that supply the same string for input and output. Run `./mach gtest 'TestStandardURL.*'` and `./mach xpcshell-test netwerk/test/unit/test_standardurl.js` after rebasing these helpers.

URI filtering in `net_FilterURIString` maps to `rust_net_filter_uri_string`. It trims leading and trailing C0 controls and space, removes interior CR, LF and tab, and preserves all other bytes. An unchanged refcounted string shares its backing buffer. The Linux ARM64 standard URL operations microbenchmark reported 19,121 µs before the port and 19,045 µs after it (median of five samples per build). The benchmark includes URI mutation and resolution, and these samples do not establish a page-load improvement. Run `./mach gtest TestStandardURL.FilterURIString` and the standard URL xpcshell suite when rebasing.

The escape path in `net_FilterAndEscapeURI` uses the same Rust byte-range calculation as the plain filter. It borrows the trimmed substring and passes the original flags and ASCII mask to Gecko’s fallible URL escaper. Run `TestStandardURL.FilterAndEscapeURI` alongside the plain-filter tests when changing either path.

Windows file URL parsing calls `rust_net_normalize_windows_file_url` before splitting the path. The helper converts literal backslashes before the first fragment marker, including in the query, and leaves percent escapes intact. An already-normalized URL reuses the caller’s input. The platform-independent native test `TestStandardURL.NormalizeWindowsFileURL` covers the shared Rust operation. On Windows, run `TestStandardURL.FileFromWindowsURL` to exercise the conversion through Gecko’s native file parser.

`URLParams::DecodeString` appends the form field’s bytes and calls `rust_net_decode_url_param`. Rust converts literal plus signs and valid percent escapes in place, then validates the combined UTF-8 string with replacement. This preserves a BOM, malformed escapes and valid multibyte characters spanning the append boundary. Run the native `TestStandardURL.DecodeURLParam*` and `TestNoVarySearch*` tests when rebasing.

`URLParams::ParseWithEquals` asks `rust_net_next_url_param` for one field at a time. Rust skips empty segments, splits on the first literal equals sign, and reports its presence separately so callers can distinguish `x` from `x=`. The caller controls whether to decode percent escapes and plus signs. Both modes repair invalid UTF-8. Gecko keeps the callback interface, including early exit for first-match lookups. Run `TestStandardURL.ParseURLParamFields`, the No-Vary-Search cache tests, and the URLSearchParams web-platform suite when rebasing.

On Linux ARM64, constructing 10,000 `URLSearchParams` objects from the same query measured 55 ms before the field parser port and 50 ms after it (median of ten batches per build after one warmup). The query joined 64 segments with ampersands, cycling through `id=<index>`, `tag=a%26b+c`, an empty segment, `bare`, and `=v=q`. Both builds returned 510,000 total fields per batch. This local xpcshell measurement includes construction and reading the size.

`URLParams::SerializeString` appends the chunks produced by the vendored Rust `form_urlencoded::byte_serialize` iterator directly to the query string. The native `TestStandardURL.SerializeURLParamBytes` test covers all 256 input byte values and passed against both implementations. The web-platform `urlsearchparams-stringifier` suite exercises the JavaScript API in a window and a worker.

On Linux ARM64, a local xpcshell microbenchmark measured a median of 131.5 ms before the port and 75 ms after it for 20,000 calls to `URLSearchParams.toString()`. To reproduce, append 32 entries with keys `key0` through `key31` and values cycling through `plain-ASCII_0123456789`, `a b+c&d=1`, and `café/東京`. Reuse that object for eleven batches, sum the returned string lengths (18,400,000 per batch), and discard the first timing from each build. These sequential local samples measure serialization only. Page-load time and memory use require separate measurements.

The first comparator port used Gecko’s stable container sort and called `rust_net_compare_url_param_keys` for UTF-16 code-unit ordering. The comparator handles shared ASCII prefixes directly and streams UTF-16 units for valid non-ASCII suffixes. Native tests compare its ordering against the previous UTF-16 conversion and exercise repeated keys, embedded NUL, supplementary characters and malformed UTF-8. Run `TestStandardURL.SortURLParamKeys`, `TestStandardURL.CompareURLParamKeys` and the window and worker variants of `urlsearchparams-sort` when rebasing.

On the same Linux ARM64 host, sorting 3,000 prebuilt 64-entry `URLSearchParams` objects took a median of 39 ms before the comparator port and 19.5 ms after it. Each object's keys cycled through the prefixes `article`, `文章`, `📖` and `recent`, followed by the decimal value of `(index * 37) % 53`. Each timing excluded creation of the batch. The medians use ten sequential batches per build after one warmup. This measures the sort operation in xpcshell.

The DNS name character check in `net_IsValidDNSHost` maps to `rust_net_has_dns_name_chars`. It borrows the host bytes. Gecko applies the 253-byte limit first and delegates other character sequences to the platform IP parser, including scoped IPv6 addresses. Run `./mach gtest 'TestDNSHost.*'` when integrating upstream changes to this path.

Upstream's `ValidateIPv4Number`, `ParseIPv4Number10`, `ParseIPv4Number` and address assembly in `netwerk/base/IPv4Parser.cpp` map to `parse_ipv4_host` and `rust_net_normalize_ipv4` in `netwerk/base/rust-helper/src/lib.rs`. The Gecko adapter borrows the host for a single call and commits the formatted result on success. The Rust parser checks arithmetic and component widths and writes at most 15 bytes of dotted decimal. Run `./mach gtest 'TestStandardURL.*'` and `./mach test netwerk/test/unit/test_standardurl.js` after upstream parser changes. To compare normalization timings, run `GTEST_ALSO_RUN_DISABLED_TESTS=1 ./mach gtest 'TestStandardURL.DISABLED_NormalizePerf*'` on both builds.

New Tab's `content-src/lib/theme-picker-shown.mjs` and `web-notification-icon.mjs` map to same-named `.ts` files. The Customize menu and notification card import them into the existing `activity-stream.bundle.js`. Babel strips the types in both webpack and Jest. The Mach build uses the preset pinned under `third_party/node`, and the local New Tab npm manifest pins the same preset. Include authored TypeScript in the bundle input hash and in the content project's type-check inputs. Run the two helpers' Jest suites and the headless `browser_customize_menu_render.js` test when rebasing these paths.

New Tab’s `content-src/lib/screenshot-utils.mjs` maps to `screenshot-utils.ts`. Cards and Top Sites share this module for screenshot URLs. It also owns the pending image loads previously tracked in `Card.jsx`. Cards associate each completion with the screenshot that started it so a late load cannot reveal its replacement prematurely. Run the related Jest suites for shared loads, retry, object URL cleanup and screenshot replacement, then run the headless `browser_topsites_section.js` test.

The New Tab tile and hover card notification selectors map from `content-src/lib/web-notification-match.mjs` to `web-notification-match.ts`. They use the content realm’s URL parser and return the Redux-owned ID array by reference. Run the `web-notification-match` Jest suite when changing origin matching or notification preferences.

New Tab story anchors use `safe-anchor-url.ts` for the URL check previously in `SafeAnchor.safeURI`. The helper parses with the content realm’s URL implementation, preserves the original HTTP or HTTPS spelling, and excludes rejected URL contents from console warnings. The SafeAnchor Jest suite exercises the rendered href.

New Tab’s story and banner visibility check now lives in `observe-visible-card.ts`. Its React caller passes a DOM element and releases the observer on teardown. Half-visible organic stories advance local recommendation rotation by story ID. Sponsored cards advance the local frequency cap by flight ID. Neither path needs viewport dimensions, topics, ranks, tracking URLs, or campaign metadata. Run the ImpressionStats and DiscoveryStreamFeed Jest suites for visibility transitions, rotation, and frequency capping.

The Rust module `netwerk/base/rust-helper/src/query_params.rs` implements the URL parameter collection. Gecko and Rust share one array of string pairs using the generated `UrlQueryPair` definition. Bulk parse, serialize and stable sort each cross the language boundary once. Lookup, append, set and delete use the same ordered representation. Setting a repeated key retains the first entry and compacts duplicates in one pass. Gecko keeps its public callback and indexed-access interfaces. Mutating adapters hold the input strings across a change so callers can pass keys and values borrowed from the same collection. The native `TestStandardURL.QueryCollectionMutationAndReuse` test exercises those lifetimes, duplicate keys, empty and missing values, and collection reuse.

The existing Linux ARM64 microbenchmarks measured medians of 45 ms for parsing, 37 ms for serialization and 15 ms for sorting after the collection port. The earlier implementation measured 50 ms, 75 ms and 19.5 ms on the same respective workloads. The serializer batches short encoded runs into a fixed 512-byte buffer and copies larger runs directly into the result. These measurements cover in-memory URL operations.

Shared URL path normalization now maps `net_CoalesceDirs` to `netwerk/base/rust-helper/src/url_path.rs`. The Rust code handles literal and percent-encoded dot segments in the existing byte buffer, preserves repeated slashes and leaves query and fragment data intact. It returns the compacted length and component boundaries so the standard URL caller can update its offsets directly. The existing fast path skips normalization for ordinary paths. At foundation validation, run `TestStandardURL.CoalescePath` and the upstream URL parsing and relative-resolution suites. Compare ordinary paths, repeated parent segments and long query suffixes separately. Timing and compatibility results for this change are pending.

The HTTP response head, document and media-element callers share the default status text lookup in `netwerk/base/rust-helper/src/http_status.rs`. Gecko retains its literal-string output and unknown-code fallback. The queued native test `TestStandardURL.DefaultHttpReasonPhrase` covers replacement of previous output and legacy phrase spellings.

The shared request and response Content-Type header parser lives in `netwerk_helper`. Rust scans byte slices, selects the effective media type and charset, and returns the charset parameter offsets in the original header. Gecko applies the result to the caller’s strings. Requests reject comma-separated lists. Responses accept lists and preserve the caller’s charset when a repeated type omits it. The native `ContentTypeParsing` tests cover both entry points.

Single-parameter URL lookup now scans borrowed query fields in Rust and decodes the value of the first matching name. Bulk parsing and the callback API share the field scanner. The native `ExtractFirstDecodedURLParam` regression covers duplicate keys, decoding, bare flags, empty names and missing values.

HTTP token validation, header value validation and case-insensitive token lookup now share a Rust module in `netwerk_helper`. The C++ entry points retain their signatures. Lookup returns a pointer into the original header. The native `HttpFields` tests cover byte classification, custom separators and empty tokens.

Alt-Svc and Server-Timing parameter lists now use Rust for quote-aware list boundaries, parameter names, values and unescaping. Gecko owns the header and consumes one alternative or metric per call. The shared scanner and its parameter offsets are private to Rust. Alt-Svc retains permissive unquoted values and Server-Timing uses token validation. The native `HttpFields.ParameterLists` and `HttpFields.BoundedParameterList` tests exercise the boundary.

Cache-Control directive parsing for HTTP requests and responses runs in `netwerk_helper`. The Rust parser borrows the header bytes and returns directive flags and optional 32-bit lifetimes. Gecko’s existing accessors retain the distinction between an absent lifetime and an explicit zero. The `TestCacheControlParser` suite covers repeated directives, overflow, quoted lists and partial results after malformed input.

Response age, freshness lifetime and stale-while-revalidate window arithmetic run in Rust. Gecko retains the response lock, header date parsing and the clock. Explicit max-age bypasses date parsing, and the Last-Modified header is read only when a heuristic is needed. The native `TestHttpResponseHead` suite covers directive precedence, redirect eligibility, the one-week cap and stale-window boundaries.

The HTTP channel’s expiration-based revalidation decision uses the parsed request directives directly in Rust. The channel retains its early load-flag and mandatory-validation checks, cache-entry error handling, and background refresh scheduling. It reads response revalidation headers only after the request policy returns an expired entry for inspection. Rust unit cases cover directive precedence, expiration boundaries and once-per-session reuse.

Network, synthesized and cached response heads use the Rust status-line parser. It reads the supplied byte range, including reason phrases with embedded NULs, and reports the reason offset to Gecko. The native `StatusLineCompatibility` and `InvalidStatusRetainsCodeAndReason` cases cover legacy versions, malformed codes, and updates to an existing response head.

Live HTTP transactions use Rust to locate the status line across input fragments. The scanner reuses the transaction’s partial-line buffer and returns an offset into the current fragment. Tests cover split and mismatched prefixes, bounded initial probes, and the leading-whitespace rules for HTTP/2, HTTP/3 and ShoutCast ICY responses on HTTP/1 connections.

At the end of each header block Rust classifies the status. A 101 upgrade completes the headers while retaining informational-response timing. A 103 can notify the Early Hints observer before Gecko waits for the next response. Other 1xx codes also resume status detection. Rust unit coverage checks the class boundaries, and `SwitchingProtocolsCompletesHeadersAfterDetach` exercises the native transaction path.

Response cache-control updates use the Rust parser result for both setting and clearing directives. Field presence is tracked separately so an unrecognized nonempty directive retains its effect on Pragma precedence.

Chunked decoding and connection reuse share one transfer-encoding header lookup. Rust distinguishes absent, nonfinal and final chunked tokens.

Rust applies the configured framing policy when an explicitly framed response closes early. Gecko prevents connection reuse regardless of whether the policy surfaces a partial-transfer error. Unit cases cover the four preference modes, chunk boundaries, plain and decoded bodies, response status and protocol version.

Rust splits unchunked HTTP body reads at the content-length boundary and returns surplus bytes to Gecko. It preserves close-delimited bodies and the legacy HTTP/1.0 allowance for an understated length. Unit cases cover short and excess reads, empty bodies and signed byte-count limits.

Rust classifies response-start status codes for protocol upgrades, empty bodies and retry handling. Gecko applies these actions after its existing WebTransport and proxy checks.

Rust decides whether 408, 421 and 425 responses trigger retries and when a 425 permits connection reuse. Gecko supplies the connection state, measures time since the last write and applies DNS, keep-alive and early-data changes. Unit cases cover the one-second HTTP/1 timeout boundary, sticky connections, streaming uploads, repeated attempts and multiplexed early-data retries.

HTTP transaction restart eligibility runs in Rust. Gecko supplies the streaming request position, attempt count and shutdown state before rewinding or dispatching a request. `replayability_and_attempt_limit_precede_shutdown` covers unreadable positions, consumed uploads, attempt limits and error precedence.

For chunked bodies Rust scans Transfer-Encoding from the end to identify the final nonempty coding. The connection reuse decision still honors other framing conditions, including conflicting Content-Length. The test `last_nonempty_coding_controls_framing` covers trailing separators, mixed case and additional codings.

Rust also frames incoming HTTP/1 header segments in batches of up to 16 using the vendored memchr crate. It reports both consumed wire bytes and normalized lengths for Gecko’s line buffer. The scanner stops at a blank line so body bytes and subsequent responses remain available to their readers. The framing pass also marks when Gecko should append to an unfinished line, unfold a continuation, or parse the previous line. `status_lines_and_folded_fields_across_reads` covers those transitions, including whitespace immediately after the status line. The Rust test `wire_lengths_and_normalized_lengths` covers mixed delimiters, a trailing CR, the body boundary and batch rollover.

When the next segment in the batch confirms a complete line can be parsed, Gecko can borrow its bytes through that parse. Split lines, folds with buffered content, and lines at the end of a batch still use the transaction buffer. The native `BorrowedAndFoldedResponseFields` case reads both kinds of field after the receive buffer has been released.

Response Content-Length parsing compares borrowed header fields in Rust and updates the response head only after a valid length is available. Its unit tests cover repeated values, conflicting spellings, trailing separators and signed integer limits.

Separate Content-Length header lines use a borrowed Rust comparison that preserves spelling and the cross-line trailing-comma rule. Partial responses use the same decimal conversion for the total after the last slash in Content-Range. The native `RepeatedLengthAndRangeTotal` test exercises both through the response head.

HTTP request heads, response heads and trailer handlers share a Rust field-line parser. It returns byte ranges into the input. Gecko resolves the header atom and copies the requested outputs after parsing succeeds. Unit tests cover name syntax, empty values, horizontal whitespace and preservation of arbitrary value bytes for caller-specific validation.

Rust classifies response status and cache directives for mandatory revalidation. Gecko reads the expiration headers only when the classifier requests them. The native `MandatoryCacheValidation` test covers status changes and max-age precedence over Expires.

HTTP/2 and HTTP/3 length fields, transaction length checks, and HTTP response length and range headers now use one Rust decimal parser. Prefix callers receive the offset of the first unconsumed byte. Whole-field callers enforce the existing string boundary. The native `DecimalPrefixOutputs` test covers end pointers and output preservation.

Request and response heads append their start lines through Rust. The request writer preserves Gecko’s version fallback, and the response writer signals when HTTP/0.9 requires skipping the entire header block. The native `SerializeStartLines` test checks the resulting bytes in a prepopulated buffer.

Request heads and redirects use a shared Rust method classifier. Custom WebDAV methods retain their existing safe-method handling. Redirect policy returns both the method rewrite and body-header decision, including their distinct behavior for a 303 response to GET.

Disk cache restoration reads original and consolidated response headers in batches of up to 16 valid fields. Rust advances the cursor, identifies the status line, stops at a malformed original field, and skips malformed effective fields. Rust returns field offsets into the cache record. Gecko borrows the original names and values and applies complete lines in order. The native `CachedHeaderBatches` case checks multiple batches, the distinct handling of malformed names in each record, and preservation of complete fields before a truncated tail.

Live response headers also use Rust field offsets. The parser ignores malformed names and rejects a NUL in the value of a valid field before Gecko stores it. Gecko borrows the trimmed value and original name while applying the field, eliminating two temporary string assignments per accepted line. `LiveResponseFieldOwnership` covers input-buffer reuse and both rejection paths.

Request and response header setters ask Rust how to apply each edit. The decision accounts for empty overrides, duplicate-field rules and whether the effective response shares storage with the original network field. Gecko applies the decision to its header array. The Rust test `edits_preserve_network_originals_and_empty_overrides` covers empty-value removal, retention, insertion, merging and replacement.

HTTP transaction trailers use a Rust iterator that returns offsets for each Server-Timing field. Other trailer names bypass Gecko atom resolution. Gecko stores matching names and trimmed values in wire order. The Rust test `preserves_matching_fields_across_line_endings` covers mixed case, unrelated and malformed fields, binary values, and a final field without a newline.

The request-head block parser shares the trailer parser’s field-offset representation. It accepts CR and CRLF delimiters, skips malformed names, and ignores an unterminated final line. The native `RequestHeaderBlockBoundaries` case covers these rules, duplicate merging, and reuse of the caller’s buffer. The current tree has no production caller of `ParseHeaderSet`, so this port carries no page-load performance claim.

Failed proxy CONNECT responses use the Rust HTTP status module to select the Gecko error reported by HTTP channels, DNS-over-HTTPS and HTTPS-Only Mode. Tests cover deployed proxies’ DNS and target-connection conventions, authentication, timeouts and unrecognized statuses.

Server-Timing headers and trailers use the Rust HTTP field parser to select each metric and its first duration and description. Gecko constructs the exposed timing objects and performs its existing duration conversion. The parser walks one metric at a time and avoids materializing nested parameter arrays.

Alt-Svc now passes one alternative at a time from Rust to the Gecko mapping code. Rust selects the protocol, authority, and final case-sensitive `ma` parameter without building nested parameter arrays. Rust splits the decoded authority at the first colon and parses a digits-only port with checked arithmetic. An authority without a colon inherits the origin host and port. Rust returns the numeric lifetime directly, using a one-day default and retaining the platform’s legacy integer conversion for unusual values. Gecko checks port safety and protocol support and applies the lifetime to the mapping. Rust tests cover list boundaries, permissive authorities, empty ages, and the `clear` directive. Allocation and latency measurements are pending.

WebTransport stream error conversion now uses Rust for the full 32-bit HTTP/3 application code range and the separate 8-bit Gecko error range. Callers retain the existing C++ entry points. Rust unit tests cover reserved wire codes, both range limits, and all 256 Gecko error values. The native `TestHttp3WebTransportSession.ErrorCodeMapping` test exercises the HTTP/3 adapter.

HTTP diagnostic logging now shares Rust classification for cookie and authentication headers across structured fields, raw response lines, and trailers. The line parser returns only the original name length for a redaction. Gecko owns the logging preference and formats the masked value. Rust tests cover all seven private names, lookalikes, whitespace, empty values, and embedded delimiters.

Alt-Svc cache keys are assembled in Rust with the existing persisted format, including the origin attributes suffix, private browsing marker, and HTTP/3 marker. Gecko supplies the canonical suffix. The native `HttpFields.AltSvcCacheKey` test checks exact keys for default and explicit ports and a container suffix.

Rust also writes the Alt-Svc mapping record. Its field order, integer widths, boolean markers, trailing delimiter, and legacy top-window and isolation slots match the existing Gecko reader. The native `HttpFields.AltSvcStorageRecord` test compares complete records byte for byte.

Rust now reads the mapping record as well. It applies each delimiter-terminated field, retains constructor defaults for missing fields, and reports whether Gecko should rebuild the cache key. Tests cover a historical top-window URL containing colons, truncation, trailing fields, and the signed decimal behavior inherited from Gecko.

Request, response, and original response header blocks share a Rust wire serializer. Gecko selects original or effective entries by provenance. Rust applies proxy and transient pruning using canonical names while retaining original casing on the wire. The native `HttpFields.FlattenWithPruning` test covers each pruning mode and the original response block. Rust sizes the output with checked arithmetic and writes names, values, and CRLF delimiters directly after any existing prefix. The native `HttpFields.AppendWireFields` test covers duplicate fields, empty values, original case, and non-UTF-8 bytes. Performance measurements are pending.

Rust now selects the action for duplicate HTTP fields in the network parser and in request or response header edits. It compares singleton values, normalizes repeated Content-Length values for comparison, and applies the first-value rule for Strict-Transport-Security. Gecko owns the ordered original and merged header entries. Rust unit tests exercise both entry points.

Rust assembles the merged value for repeated fields, preserving separate cookie and authentication lines and meaningful empty X-Frame-Options values. The native `HttpFields.MergedHeaderValues` test exercises parsed response headers and checks all four original lines alongside the merged result.

X-Content-Type-Options extraction reads the first original field directly and uses Rust to select and trim its first comma-delimited value. A second original line matters only when the first is empty. The native `FirstOriginalContentTypeOption` test covers presence, casing and repeated lines.

Cached response updates use the Rust field policy before fetching a consolidated value. Gecko preserves the cached representation metadata, applies eligible updates under the response locks, and reparses changed cache directives. The native `RevalidationHeaderUpdates` test covers a 304 with conflicting metadata and repeated Vary lines.

Date, Last-Modified and Expires share a parser for canonical HTTP dates backed by the vendored Rust `httpdate` crate. Noncanonical values go through the existing NSPR parser for compatibility. Rust unit cases cover epoch and leap-day conversion. The native `LastModifiedDateFormats` case exercises all three HTTP date formats and failure output.

Cache Age conversion shares the Rust decimal-prefix scanner with HTTP length parsing. Age accepts signed decimal prefixes, maps a missing numeric prefix to zero, and retains the host conversion for values outside the native signed integer range. The native `AgeFieldPrefixes` test checks these field semantics through current-age computation, with integer boundaries covered in Rust.

Request origins and HTTP/2 push keys use a shared Rust byte writer. Gecko retains authority canonicalization, the raw-origin fallback and origin attribute serialization. The native `RequestOriginAndPushKey` test covers IPv6, explicit and omitted ports, default-port normalization, container identity and the full serial range.

Outgoing HTTP/1 requests now serialize the start line, selected headers and optional terminating blank line in one Rust bulk write. Gecko holds the request lock from the body-framing decision through serialization. The native `TransactionRequestFraming` test covers CONNECT pruning, zero-length PUT, chunked framing and body-supplied headers.

Response serialization also writes the status line and eligible fields together. The original network-header block remains a separate cache record. The native `CachedResponseWireFormat` case checks an empty block, pruning, exact CRLF boundaries and a disk-cache format round trip.

### Overnight handoff for the 100-commit batch

The batch starts immediately after `f664cb223412` on `Flaricle`. The last code commit is `de9d6e292d90`. Response-start dispatch, transfer-coding classification, unchunked reads, partial-transfer policy and response cache directives are wired into the live HTTP path. The generated Rust/C++ declarations were inspected. Compilation, runtime tests and paired performance measurements for this tip are pending. Earlier baseline results below refer to earlier builds.

Resume on `Flaricle` with `nsHttpChunkedDecoder::ParseChunkSize` and its caller `ParseChunkRemaining`. Map how the decoder handles split size lines, chunk extensions, strict proxy CRLF settings, overflow and trailers before porting the parser. Keep the buffer and trailer ownership boundary explicit. Remove the remaining chunk line-ending metric and update its dedicated telemetry test while retaining protocol behavior tests. Add Rust cases for the input boundaries as part of the port.

At batch validation, rebuild the Linux ARM64 browser through Mach, run the `netwerk_helper` unit cases and the networking xpcshell coverage including `test_chunked_responses.js`, `test_cache-control_request.js`, `test_servers.js` and `test_http_traffic_metrics_removed.js`. Package the rebuilt binary before repeating the signed Bitwarden and AdGuard checks and paired browser workloads below. Verify the build revision for each result. The rewrite queue tracks work beyond networking.

### Rewrite queue

| Area | Current boundary | Next deliverable |
| --- | --- | --- |
| URL host parsing | Numeric suffix classification and complete IPv4 normalization run in Rust. | Replay URL tests and normalization benchmarks when integrating upstream changes. |
| Startup and session restore | Local headless Talos restore baseline recorded below. | Use the startup trace to identify main-thread work before choosing a port, then run paired comparisons with upstream. |
| Privileged UI scripts | New Tab bundles its theme-picker visibility, notification matching, notification icon, anchor URL and screenshot helpers from TypeScript. | Profile screenshot-heavy New Tab loads. Standalone privileged module emission still needs its own packaging pilot. |
| Site storage and sign-in | Policy documented and an embedded-provider partition baseline exists. | Extend tests to login completion and restart before integrating a short-lived grant. Check extension cookie access in the same scenarios. |
| Media and memory | Local VP9 playback and tab-memory baselines recorded below. | Compare playback and retained memory with upstream on the same host before choosing a queue, buffer or cache to change. |

## Module boundaries

Start with private implementations inside the existing process model. Keep DOM objects, principals, and event-loop ownership on the Gecko side. Move a whole operation across an interface when possible. For example, a restore planner could take an ordered set of tab descriptors and a resource budget and return an ordered restore decision. The browser would still own tabs, dispatch events, and persist session state. This is a proposed seam to validate against real callers and profiles.

Each module owner documents inputs, outputs, ownership, cancellation, ordering, errors, shutdown, and any persisted format. Keep storage migrations readable by the rollback build or define a reversible migration before shipping. A Rust library should be testable with ordinary values. Its Gecko adapter handles XPCOM or generated native bindings. For a privileged JS caller, evaluate Gecko's existing UniFFI integration, measuring serialization, thread hops, and cancellation behavior. Put process boundaries where isolation or existing architecture requires them. A process per module would add memory and IPC costs. [Rust/C++ interop](https://firefox-source-docs.mozilla.org/writing-rust-code/cpp-interop.html) · [Rust calls from JS](https://firefox-source-docs.mozilla.org/rust-components/uniffi-bindgen-gecko-js-dev-guide/rust-calls.html)

Enforce allowed dependencies in CI for migrated modules. Expose a small public surface and keep implementation types private. Run module tests on internal changes and reverse-dependency tests on interface changes. Keep cross-browser integration runs for interactions that a module cannot verify, such as restoring a tab while an extension listens for navigation. Ownership and tests provide change isolation even where a native change still requires relinking the browser.

## Build tooling and dependencies

Prioritize complete shared components before first-launch presentation and other polish. Write contract and regression tests with each port. Batch their execution at the end of the foundation work.

1. Keep one checkout and the existing Mach, moz.build, Cargo, packaging, and test entry points. Pin the known-good Rust, Clang, and Node toolchains in CI. Save the source revision, build options, target, and tool versions with each baseline. Exercise a clean build, an incremental rebuild, and installation from the release package.
2. Add each independent Rust implementation to the existing Cargo build graph. Generate the narrow native interface with the appropriate Gecko tooling. Test the pure implementation independently and run linked tests where Gecko services are required. Test error propagation, teardown, and calls on the owning thread. [Rust integration tests](https://firefox-source-docs.mozilla.org/testing-rust-code/index.html)
3. Pilot actual TypeScript emission on a small, fork-owned leaf module. Upstream currently type-checks JavaScript with JSDoc. Add a declared build action with a pinned TypeScript compiler, explicit inputs, transitive type dependencies, and object-directory outputs. Emit the runtime module under its existing packaged name, including the `.sys.mjs` suffix where required. Preserve lazy imports, resource substitutions, and script/module scope. Generate debugger source maps and verify that stacks resolve to the authored source. [Firefox TypeScript guide](https://firefox-source-docs.mozilla.org/code-quality/typescript/enabling.html) · [Compiler options](https://www.typescriptlang.org/docs/handbook/compiler-options.html)
4. Validate incremental invalidation by editing a type, renaming a source, and deleting a source. Check that stale modules disappear from the package. Run the pilot in local frontend builds, full builds, and CI packaging with offline dependencies. Keep a single authoritative source for each emitted file.
5. Review new dependencies against the current vendored graph. Compare target support, maintenance, transitive size, compile time, startup work, and steady-state allocations. Keep platform decoder and graphics APIs behind narrow adapters. A native Rust wrapper can own scheduling and resource management while drivers continue to supply accelerated operations.

### Retaining build workflows

Retain all inherited GitHub Actions workflows and Taskcluster definitions when integrating upstream updates. Add fork-specific jobs alongside them. Keep the upstream Mach and Taskcluster entry points as the build contract. A Rust port must compile and link through the ordinary Firefox build and pass its component tests. Use `./mach package` to exercise distribution packaging, then smoke-test the executable from the extracted package. The local reference target is Linux ARM64 desktop. Taskcluster carries additional Linux, macOS, Windows, Android/GeckoView, Fenix, and iOS build definitions. Verify each claimed platform on an appropriate runner. Signing, notarization, release publication, and update delivery require fork-specific infrastructure before distributing releases. The GitHub mirror job only advances the upstream reference branch.

### Pacman release packages

Ship the desktop browser as `flaricle` for both `aarch64` (ARM64) and `x86_64` (x64). After the foundation rewrite, package the matching Mach build for each architecture with a shared PKGBUILD. Produce a separate signed `.pkg.tar.zst` for each target. Give Flaricle its own launcher, installation directory and desktop entry so it can coexist with Firefox. Before publishing, install and upgrade each package in a clean matching Arch environment, launch the installed browser, and check profile preservation and package removal. The existing Linux ARM64 Mach archive precedes this packaging work.

## Default site isolation

Use the scheme and registrable domain as the site boundary within each Firefox user container and browsing mode. This separates `google.com` from `example.com` while allowing HTTPS subdomains of the same registrable domain to honor existing cookie and origin scopes. Closing the last ordinary tab leaves persistent first-party data subject to its normal expiry and user settings. Use Gecko's established handling for IP addresses, local hosts and opaque origins. Firefox already keys third-party state by top-level site. Start by measuring what the inherited policy permits, especially automatic storage-access exceptions. [Firefox state partitioning](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/State_Partitioning)

Start with a browser test using controlled sites A and B that each embed C. Set distinct cookies and storage markers for C under A, under B and on a direct visit to C. Check both the request cookies received by the fixture server and values available to scripts. Cover localStorage, IndexedDB, workers and cache storage, then repeat the supported tests across private windows and user containers. Verify Firefox add-ons that legitimately use cookie permissions and partition keys. [WebExtensions cookie partitions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/cookies)

For redirect-based sign-in, the provider uses its own first-party session and returns a login result to the requesting site. Both cookie jars stay isolated throughout. A redirect alone grants zero additional storage access. End any temporary permission when the browser delivers the result, even if both tabs remain open and the requesting site is still creating its session. Revocation leaves each site's first-party sign-in cookies in its own container. In ordinary browsing, verify across a full browser restart that both sites retain their unexpired persistent sign-in cookies and that the embedded access grant has expired. For a login that relies on session cookies, offer “Remember this login in this container” as an explicit opt-in in ordinary browsing. Show the offer only when Flaricle can reliably identify the session cookies needed for that login. When their purpose is ambiguous, omit the offer and preserve normal cookie lifetimes. Test a site with indistinguishable login and cart session cookies: the offer stays hidden and neither cookie gains persistence. Scope the choice to the selected site and user container. For a federated login, the requesting site and identity provider each require their own opt-in to remember session cookies. Test a clean restart after opting in only on the requesting site: its remembered login survives, while the provider's session cookie follows its ordinary lifetime. Private browsing and other containers retain their own lifetimes. Honor cookie deletion, sign-out, clearing site data, and server-side invalidation. Test restart with and without opt-in, and verify that a cleared or signed-out login stays cleared after another restart.

Ordinary user-initiated redirect sign-in proceeds without an extra Flaricle prompt. When an embedded provider needs access to its own sign-in cookies, show a browser prompt naming the requesting site and provider. Approval covers one attempt across tabs in the requesting site's container for that specific provider. Work, Personal, and private browsing each retain their own boundary. A second provider must obtain its own approval for embedded access, including when the first provider redirects to it. Keep the grant in memory and give it a hard ten-minute lifetime from approval. An active attempt can continue in another tab in the same site container after the initiating tab closes. Delivering the result, cancelling the attempt, closing its provider popup, or closing the last requesting-site tab revokes access across the container immediately. Opening another tab preserves the original deadline. After expiry the user can start a new attempt.

If the browser cannot reliably identify result delivery, use a provider-supported popup or full-page flow. If neither is available, explain the limitation and keep storage partitioned. Test continuing in a second tab after closing the first, revocation when the last requesting-site tab closes, completion with both tabs still open, delayed session creation, cancellation, prompt denial, expiry during verification, unrelated tabs, third-party redirects, and crash/session restore. Use a controllable clock to test access immediately before and at expiry. [Storage Access API](https://developer.mozilla.org/en-US/docs/Web/API/Storage_Access_API)

## Telemetry removal

Successful transactions no longer inspect the peer address to count IPv4 and IPv6 usage by HTTP version. The dual-stack and HTTP/2 server tests still exercise real requests.

HTTP channels no longer classify requests for traffic telemetry by private browsing, principal, third-party status, service class or tracker category. The transaction and TCP/UDP connection paths no longer collect category lists, counts or byte totals for the removed metrics. The transaction transfer size remains available for its functional callers.

HTTP transactions no longer allocate an ECH retry counter map or record the four ECH retry distributions and the transaction outcome retry distribution. The functional restart count still limits request attempts.

HTTP transactions no longer calculate or record upload and download throughput distributions or retain a copy of the Server header for throughput classification. The 25 Glean metrics and their generated type declarations have been removed.

The Alt-Svc cache no longer collects expired HTTP/3 mapping ages or counts route target changes. Both Glean definitions and their recording sites have been removed.

SessionStartup uses shutdown checkpoints and the legacy session state flag to classify crashes locally. It skips the availability event, preference snapshots for reporting, and the idle traversal that counted pinned tabs. Tab-group integrity checks still warn locally about damaged references before deferred restore discards the old state. The checks no longer tally healthy groups or write Glean counters.

Session-file reads retain ordered recovery and legacy fallback without reporting read latency, file availability, corruption counts, or decryption failures. Session writes preserve shutdown blockers, backup rotation and local error logging. They skip the file stat and tab and window counts used for telemetry. Exercise these paths with the session-store xpcshell directory and the Marionette suite `test_session_availability.py`. Windows also runs `test_receive_push_messages_session.py`.

Session restore no longer collects the tab and window counts or eager-tab durations in `StartupPerformance`. The completion notification and local timestamp are available to Talos. Exercise both a populated session and a session with only closed windows using the Marionette test `test_restore_counts.py`. SessionStore also omits the startup outcome, the New Tab action and the Nimbus exposure for that action. Run the Marionette suites `test_session_outcome.py` and `test_new_tab_on_restore.py` when merging upstream restore changes.


Flaricle removes browser telemetry from Mozilla and other providers. Desktop Firefox-on-Glean starts with ordinary collection disabled. Its Rust uploader discards every request, including queued deletion requests from older profiles. Legacy TelemetrySend disables scheduled, standalone and shutdown submissions. On upstream merges check the transport implementations and run the FOG preference, OHTTP, and Flaricle legacy transport tests. New Tab’s cached and uncached startup paths no longer measure the first visibility timestamp or send window dimensions with a session-start action. Top Sites no longer scans the visible tiles on mount and update to report icon types, pinned counts, or search shortcut counts. Direct tile clicks dispatch navigation or search actions without click or dwell reports. Rendering organic and sponsored tiles no longer installs impression observers or measures grid columns for reporting. Story and banner visibility no longer dispatches loaded-content or impression reports. Banner clicks dispatch only navigation. The Topics widget opens the selected destination without a view report, click report, or campaign query parameters. Direct story-card clicks send the navigation action without a dwell identifier, click report, or topic and layout metadata. Native middle-click and context-menu gestures on these cards no longer dispatch an open-intent report. The shared link menu dispatches the selected command and any user-facing toast. Opening a regular or private window from this menu carries only navigation data. History deletion and section blocking preserve the confirmation flow without recording the selection. Closing either Top Sites editor dispatches its local state action. The Windows uninstaller deletes legacy uninstall reports for its installation. The browser no longer creates them. Continue the inventory across crash submission, installer reporting, attribution, experiments, sponsored content, bundled SDKs, Android, and local metric stores. A desktop transport test covers only the paths it exercises.

## Default appearance

On the first desktop launch with this change, profiles without an explicit appearance choice start in Dark. Users can select Light or Device in the appearance picker. On HTTP and HTTPS pages, the FlaricleDarkPage child actor respects the preferred scheme and forced colors. It checks the root and body background before applying a screen-only fallback to light pages. The fallback reverses lightness and rotates hue, with counter-filters on images, video, canvas and embedded documents. GPU color clipping, CSS background images, author filters and compositor costs still need coverage. Run the browser-general dark page paint test when changing the actor.

## Firefox add-on compatibility

Prioritize Bitwarden Password Manager and AdGuard AdBlocker during core migrations. On the Linux ARM64 fork, the publisher packages from AMO (Bitwarden 2026.11.2 and AdGuard 5.6.4.15) matched their published SHA-256 hashes, installed together into a fresh profile, and had active WebExtension policies and verified signatures before and after restart. Repeat with `python testing/extensions/flaricle_signed_addons.py /path/to/firefox bitwarden.xpi adguard.xpi` using a Python environment with the in-tree Marionette driver. Exercise Bitwarden unlock and origin-matched autofill with test credentials, and AdGuard blocking, exceptions, and rule persistence against local fixtures. Repeat on matching upstream. After the foundation ports, offer the two official listings independently during first launch, with an explicit skip and the normal permission prompt for each install. [Bitwarden listing](https://addons.mozilla.org/firefox/addon/bitwarden-password-manager/) · [AdGuard listing](https://addons.mozilla.org/firefox/addon/adguard-adblocker/)

Treat the matching upstream Firefox revision as the behavioral reference. Preserve WebExtensions API schemas, permissions, process isolation, identifiers, storage, background lifecycle, event ordering, and content-script worlds. Keep the Firefox-compatible runtime available to existing extensions. Validate extension-visible browser identity and version ranges when branding changes. Extension IDs affect update lookup and ownership of stored data. [Add-on identifiers](https://extensionworkshop.com/documentation/develop/extensions-and-the-add-on-id/)

Run the upstream extension suites and use the same unmodified Manifest V2 and V3 fixture packages on upstream and Flaricle, with separate disposable profiles. Cover toolbar actions, content-script injection across navigation, messaging and disconnects, host permission grants and revocation, storage after restart, private windows, themes, and network filtering where the reference supports it. Compare observable events, values, permission prompts, and errors. Include one extension that watches tab restoration in the restore pilot.

At `59b4754dad26`, the Linux ARM64 fork passed nine xpcshell runs from eight upstream extension test files. They covered match patterns, content-script permission changes, optional host permissions, declarative request filtering by URL, redirect transforms, rules across redirects, file access, and webRequest URL filters. Seven Android-only manifest entries were skipped. This run used the fork build and the repository’s extension fixtures. The paired upstream run and signed-XPI lifecycle checks are outstanding.

Use temporary installs for rapid API tests. Separately exercise a normally signed XPI on the intended release configuration through installation, restart, update, disable/re-enable, and removal. Include a listed add-on and a self-distributed update fixture, and verify invalid signatures are rejected according to the reference policy. Record the extension versions and test expected behaviors against upstream first. Before distribution, verify the fork's actual access to listing, signing trust, blocklist, and update services. Desktop results apply only to the tested platforms and add-ons. [Temporary installation](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) · [Signed distribution and updates](https://extensionworkshop.com/documentation/publish/self-distribution/)

## Performance and release measurements

| User goal | Workload and measurements | First alternatives to compare |
| --- | --- | --- |
| Faster launch and loading | Cold and warm launch to usable window, session restore to first usable tab, replayed navigations to first contentful paint and largest contentful paint | Defer eager imports, shorten main-thread tasks, restore selected tab first, eliminate repeated reads |
| Lower RAM use | Collect AWSY reports and OS process-tree proportional set size on Linux at idle, after tab growth, after closing tabs, and after settling. Record peak and retained memory | Release stale references, bound caches, share immutable data, remove copies across interfaces |
| Responsive video | Fixed local media at 1080p60 and 4K where supported. Measure play-to-first-presented-frame, seek-to-frame, dropped frames, A/V drift, CPU, and memory. Repeat with hardware decoding and fallback, foreground and background, under scrolling and tab switching | Remove frame copies, bound decoder queues, fix scheduling, preserve hardware surfaces |
| Responsive interaction | Input-to-presentation delay and long main-thread tasks while opening tabs, typing in the address bar, and using an extension during playback | Batch work and move independent computation off the UI thread |

Use optimized upstream and fork builds with matched configuration, machine, thermal state, OS, driver, display, codec, profile snapshot, and extension set. Record raw samples and profiler traces. Interleave baseline and candidate runs. Start with 20 paired runs for timing, estimate variance, and increase samples before interpreting tail behavior. Report median, tail, absolute differences, and confidence intervals. Collect startup and RAM on low-memory hardware as well as on the development machine. Use local media and replayed pages to control network variation, then validate representative real journeys separately. [AWSY](https://firefox-source-docs.mozilla.org/performance/memory/awsy.html) · [Browsertime and MozPerftest](https://firefox-source-docs.mozilla.org/testing/perfdocs/developing.html)

Set numerical release budgets after baseline repeatability is known, before evaluating the candidate. Require compatibility checks to pass and the confidence interval for each critical regression to stay within its agreed budget. Promote a performance optimization when the target metric improves beyond measurement noise and the other workloads stay within budget. A Rust port can earn its place through ownership or maintainability at performance parity. Give that decision its own rationale. A rewrite alone establishes no speed or memory gain.

### Session restore baseline

At `3bd590324626`, the optimized Linux ARM64 build took a median **692 ms** on the Talos session-restore timer. The timer uses the latest eager tab restore event, or the start of restoration when no such event occurs. The nearest-rank 95th percentile was **703 ms** across 20 headless launches. Talos reported a suite score of 693 ms. These are local fork measurements. An upstream comparison and a visible-window measurement of the first usable tab are still open.

Reproduce with `MOZ_HEADLESS=1 python3.12 mach talos-test -a sessionrestore --cycles 20`. Keep profiling in a separate run using `--cycles 1 --gecko-profile` and set `DISABLE_PROFILE_LAUNCH=1` to keep the viewer closed. During this run, Gecko rejected remote favicon loads from the fixture that lacked a loading principal. Preserve the fixture and profile settings for comparisons.

The separate profiled launch reported 84 tabs in one window and zero eager tab restores, so its 664 ms result used the restoration-start fallback. In the first 724 ms, 48 parent main-thread samples included the V4L2 device probe. Repeat on a visible window with representative hardware before changing video initialization.

Raw restore times in launch order (ms): 653, 595, 626, 694, 683, 642, 703, 710, 701, 695, 693, 696, 691, 688, 647, 701, 656, 697, 676, 696.

After removing session-startup and session-file reporting, the same 20-launch workload at `fee716ca8797` measured a 691 ms median and a 751 ms nearest-rank 95th percentile. Talos reported 692 ms. The independent runs differ by −1 ms at the median and +48 ms at the 95th percentile. These unpaired samples do not establish a speedup or explain the tail difference. The benchmark predates the absolute-URL port.

Raw restore times in launch order (ms): 662, 692, 690, 763, 751, 632, 635, 654, 706, 719, 596, 593, 714, 688, 692, 648, 708, 697, 692, 637.

### Local video playback baseline

The Linux ARM64 headless build at `70532e11dca1` played a six-second local VP9 clip at 1920×1080 and 60 fps. Across 20 trials after one warmup, median time from requesting playback to first frame submission was 19.37 ms (95th percentile 26.66 ms). Seeking to 2.5 seconds took 47.75 ms at the median (95th percentile 49.32 ms) to submit a frame at or beyond the target. The video element reported four dropped frames across 1,206 total frames in the post-seek observation intervals. These compositor submission timings cover a warm local file in one browser process. Display latency, network streaming and the hardware decoder path need separate measurements.

Generate the fixture and run the harness with a Python environment containing the in-tree Marionette driver. Each JSON line contains one trial, starting with warmup trial zero.

```sh
ffmpeg -v error -f lavfi -i testsrc2=size=1920x1080:rate=60 -t 6 -an -c:v libvpx-vp9 -b:v 4M -deadline realtime -cpu-used 8 -g 60 -threads 4 -row-mt 1 clip.webm
python testing/performance/flaricle_video_playback.py /path/to/firefox clip.webm
```

### Memory after closing tabs

On Linux ARM64, the optimized headless fork at `60fe80702cf6` used a median 502.5 MiB of process-tree proportional set size (PSS) with one blank tab, 567.0 MiB with ten additional local article tabs, and 495.4 MiB ten seconds after closing those ten tabs. PSS apportions shared resident pages across the processes mapping them. Each trial starts a new browser and profile. Startup and background work can continue between samples.

| Trial | Initial (MiB) | Loaded (MiB) | After close (MiB) |
| --- | ---: | ---: | ---: |
| 1 | 503.3 | 566.1 | 494.2 |
| 2 | 502.5 | 564.2 | 492.5 |
| 3 | 501.3 | 568.0 | 495.6 |
| 4 | 501.1 | 567.0 | 495.4 |
| 5 | 503.5 | 568.6 | 496.4 |

Run `python testing/performance/flaricle_tab_memory.py /path/to/firefox` on Linux with the in-tree Marionette driver and psutil. Each tab loads a distinct file URL for the same 1,000-section document. Initial and loaded samples each follow a five-second settling interval. The JSON output includes the number of browser processes in each sample. Repeat with separate HTTPS sites and extensions to measure the cost of site isolation. A matched upstream run is needed to estimate the fork's effect on RAM use.

## Order of delivery

| Milestone | Deliverable and exit criterion |
| --- | --- |
| 0. Baseline | Reproducible upstream and fork packages, initial signed add-on matrix, workload recordings, memory reports, and results on the first platform. Confirm one browser can roll back using a disposable copy of a migrated profile. |
| 1. Two small pilots | Ship one TS leaf through the actual packaging path. Select a single deterministic Rust operation from a measured startup or restore path. Compare existing and new implementations on identical inputs and profile the entire call. If another operation dominates the measured delay, move the pilot there. |
| 2. First performance release | Address the largest verified cost among startup work, retained memory, and video scheduling. Document alternatives and compare the best existing-language fix against the Rust design. Run media, browser, and extension tests using both implementations during rollout. |
| 3. Expand by subsystem | Move one owned module at a time through storage, browser services, UI, media, and other native subsystems according to eligibility and measured value. Revisit high-coupling engine work after the interfaces, target matrix, and upstream maintenance cost are understood. |
| 4. Sustain the fork | Regularly merge upstream fixes, replay contract tests, audit the dependency inventory, and rerun performance comparisons. Remove the superseded implementation after the rollback window and retain its behavior fixtures. |

Start validation on Linux ARM64, the current build host. Select additional OS and hardware targets before claiming release support. The first decisions that would change the pilot are which hardware exhibits playback problems, and whether daily use is dominated by fresh starts or large restored sessions.

## Windows host privacy

Flaricle locks Windows frequent and recent site Jump Lists and download registration in Recent Documents off, including for profiles with older preferences. Static task shortcuts remain available. New downloads and saved pages carry the applicable Mark of the Web zone without source or referrer URLs. Previously saved files can retain their original metadata. These controls limit voluntary disclosure to Windows. Protecting live cookies or decrypted pages from a privileged host requires running the browser on a trusted operating system.
