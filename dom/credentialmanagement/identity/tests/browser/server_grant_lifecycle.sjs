/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

function handleRequest(request, response) {
  const rp = "https://example.com";
  const idp = "https://example.net";
  response.setHeader(
    "Cache-Control",
    request.queryString === "history" ? "private, max-age=60" : "no-store"
  );
  switch (request.queryString) {
    case "manifest":
      response.setHeader("Content-Type", "application/json");
      response.setHeader("Access-Control-Allow-Origin", "*");
      response.write(
        JSON.stringify({
          accounts_endpoint: "server_accounts.json",
          id_assertion_endpoint: request.path + "?assert",
        })
      );
      break;
    case "assert":
      response.setHeader("Content-Type", "application/json");
      response.setHeader("Access-Control-Allow-Origin", rp);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.write(
        JSON.stringify({ continue_on: idp + request.path + "?popup" })
      );
      break;
    case "callback":
      response.setHeader("Content-Type", "text/html");
      response.write(`<!doctype html><script>
        const channel = new BroadcastChannel(location.hash.slice(1));
        channel.postMessage("callback received");
        channel.close();
      </script>`);
      break;
    case "redirect":
      response.setStatusLine(request.httpVersion, 302, "Found");
      response.setHeader("Location", rp + request.path + "?callback");
      break;
    default:
      response.setHeader("Content-Type", "text/html");
      response.write("<!doctype html><title>Sign-in storage fixture</title>");
  }
}
