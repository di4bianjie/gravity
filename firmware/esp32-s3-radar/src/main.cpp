#include <Arduino.h>
#include "ConfigStore.h"
#include "WiFiManager.h"
#include "ApiClient.h"

ConfigStore config;
WiFiManager wifi;
bool configured = false;
bool previouslyConnected = false;
uint32_t checkedAt = 0;

void setup() {
    Serial.begin(115200);
    delay(1000);
    Serial.println("GRAVITY_P0 stage=1 WIFI_HEALTH");
    config = ConfigStore::load();
    configured = config.validForHealth();
    if (!configured) {
        Serial.println("CONFIG_REQUIRED check local secrets.h SSID and LAN root URL");
        return;
    }
    Serial.println("CONFIG_LOADED credentials_hidden");
    wifi.begin(config);
}

void loop() {
    if (!configured) { delay(20); return; }
    wifi.tick(millis());
    const bool connected = wifi.connected();
    if (connected && (!previouslyConnected || uint32_t(millis() - checkedAt) >= 10000)) {
        ApiClient api(config.backendUrl);
        const HealthResult result = api.health();
        checkedAt = millis();
        Serial.printf("HEALTH http=%d healthy=%s\n", result.httpStatus, result.healthy ? "true" : "false");
    }
    previouslyConnected = connected;
    delay(10);
}

