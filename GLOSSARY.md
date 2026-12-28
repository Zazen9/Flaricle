# Flaricle privacy

Flaricle's privacy model defines which browser-held data a website can access during browsing and sign-in.

## Language

**Site container**:
A privacy boundary for a site's cookies and other browser-held website data, identified by scheme and registrable domain within the user's chosen Firefox container and browsing mode. HTTPS pages on mail.google.com and accounts.google.com share a site container while retaining their own origin and cookie scopes.

**Sign-in connection**:
A temporary interaction between a requesting site and an identity provider for one sign-in attempt. Each participant keeps its own **site container** throughout the interaction.
