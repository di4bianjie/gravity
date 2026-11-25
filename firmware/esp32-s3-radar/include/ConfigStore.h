#pragma once
#include <Arduino.h>

struct ConfigStore {
    String ssid;
    String password;
    String backendUrl;
    String deviceToken;
    static ConfigStore load();
    bool validForHealth() const;
};

