/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

function handleRequest(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.host === "example.org" && request.queryString === "authorize") {
    if (
      request.hasHeader("Cookie") &&
      request.getHeader("Cookie") === "providerSession=active"
    ) {
      response.setStatusLine(request.httpVersion, 303, "See Other");
      response.setHeader(
        "Location",
        "https://example.net" + request.path + "?complete"
      );
      return;
    }
  } else if (
    request.host === "example.net" &&
    request.queryString === "complete"
  ) {
    response.setHeader(
      "Set-Cookie",
      "siteSession=active; SameSite=Lax; Secure; Max-Age=3600"
    );
    response.setHeader("Content-Type", "text/html");
    response.write("<!doctype html><title>Signed in</title>");
    return;
  }
  response.setStatusLine(request.httpVersion, 403, "Forbidden");
}
