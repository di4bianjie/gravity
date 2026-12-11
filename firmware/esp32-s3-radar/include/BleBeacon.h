#pragma once
#include <GravityCore.h>
#include <Arduino.h>
#include <Preferences.h>
#include "BlePairing.h"
class BleBeacon {
public:
    void begin();
    bool set(const gravity::Token& token,uint32_t seconds);
    bool clear();
    void tick();
    uint32_t remaining() const { return lease_.remaining(millis()); }
    bool revoking() const { return revoking_; }
private:
    bool advertise(uint8_t* data, size_t size, uint16_t interval);
    void stop();
    bool ready_ = false;
    gravity::BeaconLease lease_;
    bool broadcasting_ = false;
    bool revoking_ = false;
    uint32_t generation_ = 0;
    uint32_t revocableGeneration_ = 0;
    uint32_t revokeStarted_ = 0;
    uint32_t queuedSeconds_ = 0;
    gravity::Token key_{}, token_{}, queuedToken_{};
    Preferences storage_;
};
