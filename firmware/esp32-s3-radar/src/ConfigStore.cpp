#include "ConfigStore.h"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

ConfigStore ConfigStore::load() {
    ConfigStore config{GRAVITY_WIFI_SSID, GRAVITY_WIFI_PASSWORD,
                       GRAVITY_BACKEND_URL, GRAVITY_DEVICE_TOKEN};
    config.backendUrl.trim();
    while (config.backendUrl.endsWith("/")) config.backendUrl.remove(config.backendUrl.length() - 1);
    return config;
}

bool ConfigStore::validForHealth() const {
    if (ssid.isEmpty() || ssid.length() > 32) return false;
    // P0 LAN contract: root HTTP URL, without path, credentials, query or fragment.
    if (!backendUrl.startsWith("http://")) return false;
    const String authority = backendUrl.substring(7);
    if (authority.isEmpty() || authority.indexOf('/') >= 0 || authority.indexOf('@') >= 0 ||
        authority.indexOf('?') >= 0 || authority.indexOf('#') >= 0 ||
        authority.indexOf(' ') >= 0 || authority.indexOf('\n') >= 0 || authority.indexOf('\r') >= 0) return false;
    const String host = authority.substring(0, authority.indexOf(':') < 0 ? authority.length() : authority.indexOf(':'));
    return host != "localhost" && host != "0.0.0.0" && !host.startsWith("127.");
}

