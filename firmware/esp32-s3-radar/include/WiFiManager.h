#pragma once
#include "ConfigStore.h"

class WiFiManager {
public:
    void begin(const ConfigStore& config);
    void tick(uint32_t now);
    bool connected() const;
private:
    String ssid_;
    String password_;
    bool connecting_ = false;
    bool wasConnected_ = false;
    uint32_t attemptAt_ = 0;
    uint32_t retryAt_ = 0;
};

