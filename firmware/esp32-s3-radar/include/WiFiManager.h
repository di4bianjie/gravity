#pragma once
#include "ConfigStore.h"
#include <ctime>

class WiFiManager {
public:
    void begin(const ConfigStore& config);
    void tick(uint32_t now);
    bool connected() const;
    static std::time_t verifiedTime();
#ifdef GRAVITY_PHASE3_LAB
    void setLabWifi(bool enabled);
#endif
private:
    String ssid_;
    String password_;
    const char* ntpServer_ = nullptr;
    bool connecting_ = false;
    bool wasConnected_ = false;
    uint32_t attemptAt_ = 0;
    uint32_t retryAt_ = 0;
#ifdef GRAVITY_PHASE3_LAB
    bool suspended_ = false;
#endif
};

