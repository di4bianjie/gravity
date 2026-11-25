#include "WiFiManager.h"
#include <WiFi.h>

void WiFiManager::begin(const ConfigStore& config) {
    ssid_ = config.ssid;
    password_ = config.password;
    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(false);
    retryAt_ = millis() - 5000;
}

bool WiFiManager::connected() const { return WiFi.status() == WL_CONNECTED; }

void WiFiManager::tick(uint32_t now) {
    if (connected()) {
        if (!wasConnected_) Serial.println("WIFI_CONNECTED");
        wasConnected_ = true;
        connecting_ = false;
        return;
    }
    if (wasConnected_) {
        Serial.println("WIFI_DISCONNECTED");
        wasConnected_ = false;
        connecting_ = false;
        retryAt_ = now;
    }
    if (connecting_) {
        if (uint32_t(now - attemptAt_) >= 15000) {
            WiFi.disconnect();
            connecting_ = false;
            retryAt_ = now;
            Serial.println("WIFI_CONNECT_TIMEOUT retry_in_ms=5000");
        }
        return;
    }
    if (uint32_t(now - retryAt_) >= 5000) {
        WiFi.begin(ssid_.c_str(), password_.c_str());
        attemptAt_ = now;
        connecting_ = true;
        Serial.println("WIFI_CONNECTING");
    }
}

