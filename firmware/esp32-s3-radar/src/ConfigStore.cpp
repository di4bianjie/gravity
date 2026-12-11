#include "ConfigStore.h"
#include "HostHttp.h"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

#ifndef GRAVITY_TLS_CA_PEM
#define GRAVITY_TLS_CA_PEM ""
#endif
#ifndef GRAVITY_SNTP_SERVER
#define GRAVITY_SNTP_SERVER "pool.ntp.org"
#endif

ConfigStore ConfigStore::load() {
    ConfigStore config;
    config.ssid = GRAVITY_WIFI_SSID;
    config.password = GRAVITY_WIFI_PASSWORD;
    config.backendUrl = GRAVITY_BACKEND_URL;
    config.deviceToken = GRAVITY_DEVICE_TOKEN;
    config.caPem = GRAVITY_TLS_CA_PEM;
    config.ntpServer = GRAVITY_SNTP_SERVER;
#if defined(GRAVITY_PHASE3_LAB) && defined(GRAVITY_LAB_ROUTE_IPV4)
    config.labAddress = GRAVITY_LAB_ROUTE_IPV4;
#endif
    config.backendUrl.trim();
    return config;
}

bool ConfigStore::labHttpAllowed() {
#ifdef GRAVITY_ALLOW_LAB_HTTP
    return true;
#else
    return false;
#endif
}

bool ConfigStore::validForHealth() const {
    gravity::http::Endpoint endpoint;
    return !ssid.isEmpty() && ssid.length() <= 32 &&
           gravity::http::parseEndpoint(backendUrl.c_str(), labHttpAllowed(), endpoint) &&
           (!endpoint.tls || (caPem[0] && ntpServer[0]));
}

