// The existing Host wildcard may compile this file as an empty translation unit.
// Only the dedicated environment may define this firmware's setup()/loop().
#if defined(GRAVITY_WIFI_ONLY)
#include <Arduino.h>
#include <WiFi.h>
#include "WiFiManager.h"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

namespace {
WiFiManager wifi;
bool configured = false;
bool wasConnected = false;
bool ipReported = false;
IPAddress reportedIp;
}

void setup() {
    Serial.begin(115200);
    delay(1000);
    Serial.println("GRAVITY_WIFI_ONLY commissioning");
    // Reuse the shared configuration type, but consume ONLY these two macros.
    // Do not call load()/validForHealth(): commissioning has no backend contract.
    ConfigStore config;
    config.ssid = GRAVITY_WIFI_SSID;
    config.password = GRAVITY_WIFI_PASSWORD;
    configured = !config.ssid.isEmpty() && config.ssid.length() <= 32;
    if (!configured) {
        Serial.println("WIFI_CONFIG_REQUIRED ssid_must_be_1_to_32_bytes");
        return;
    }
    wifi.begin(config);
}

void loop() {
    if (!configured) { delay(20); return; }
    wifi.tick(millis()); // Original timeout/backoff/reconnection policy, unchanged.
    const bool connected = wifi.connected();
    if (!connected) {
        if (wasConnected) Serial.println("WIFI_RECONNECTING");
        wasConnected = false;
        ipReported = false;
    } else {
        const IPAddress ip = WiFi.localIP();
        if (ip != IPAddress(0, 0, 0, 0) && (!ipReported || ip != reportedIp)) {
            Serial.print("WIFI_IP=");
            Serial.println(ip);
            reportedIp = ip;
            ipReported = true;
        }
        wasConnected = true;
    }
    delay(5);
}
#endif
