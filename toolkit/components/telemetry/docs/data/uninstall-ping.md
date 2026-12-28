# Windows uninstall reports

Flaricle deletes legacy uninstall reports during delayed telemetry initialization on Windows and after a successful uninstall. Cleanup matches the current installation’s path hash in the vendor directory. The browser no longer generates these reports, and the uninstaller performs cleanup locally.
