#pragma once
#include <Arduino.h>

struct ConfigStore {
    String ssid;
    String password;
    String backendUrl;
    String deviceToken;
    const char* caPem = "";
    const char* ntpServer = "pool.ntp.org";
#ifdef GRAVITY_PHASE3_LAB
    const char* labAddress = "";
#endif
    static bool labHttpAllowed();
    static ConfigStore load();
    bool validForHealth() const;
};

