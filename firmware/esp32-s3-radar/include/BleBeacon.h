#pragma once
#include <GravityCore.h>
#include <Arduino.h>
class BleBeacon {
public:
    void begin();
    bool set(const gravity::Token& token,uint32_t seconds);
    void clear();
    void tick();
    uint32_t remaining() const { return lease_.remaining(millis()); }
private:
    bool ready_ = false;
    gravity::BeaconLease lease_;
    bool broadcasting_ = false;
};
