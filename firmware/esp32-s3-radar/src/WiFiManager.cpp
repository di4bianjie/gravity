#include "WiFiManager.h"
#include <WiFi.h>
#include <atomic>
#include <esp_sntp.h>

namespace {
std::atomic<bool> synchronized{false};
void timeSynchronized(timeval*) { synchronized.store(true); }
}

std::time_t WiFiManager::verifiedTime() {
    const auto now = std::time(nullptr);
    return synchronized.load() && int64_t(now) >= 1735689600LL && int64_t(now) < 4102444800LL ? now : 0;
}

void WiFiManager::begin(const ConfigStore& config) {
    ssid_ = config.ssid;
    password_ = config.password;
    ntpServer_ = config.backendUrl.startsWith("https://") ? config.ntpServer : nullptr;
    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(false);
    retryAt_ = millis() - 5000;
}

bool WiFiManager::connected() const {
#ifdef GRAVITY_PHASE3_LAB
    if (suspended_) return false;
#endif
    return WiFi.status() == WL_CONNECTED;
}

#ifdef GRAVITY_PHASE3_LAB
void WiFiManager::setLabWifi(bool enabled) {
    suspended_ = !enabled;
    // Keep the driver alive while the network task closes sockets and frees RX buffers.
    if (!enabled) WiFi.disconnect(false, false);
    wasConnected_ = connecting_ = false;
    synchronized.store(false);
    retryAt_ = millis() - 5000;
}
#endif

void WiFiManager::tick(uint32_t now) {
#ifdef GRAVITY_PHASE3_LAB
    if (suspended_) return;
#endif
    if (connected()) {
        if (!wasConnected_) {
            Serial.println("WIFI_CONNECTED");
            if (ntpServer_) {
                synchronized.store(false);
                sntp_set_time_sync_notification_cb(timeSynchronized);
                configTime(0, 0, ntpServer_);
            }
        }
        wasConnected_ = true;
        connecting_ = false;
        return;
    }
    if (wasConnected_) {
        Serial.println("WIFI_DISCONNECTED");
        wasConnected_ = false;
        synchronized.store(false);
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

