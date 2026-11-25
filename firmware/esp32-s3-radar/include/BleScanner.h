#pragma once
#include <GravityCore.h>
// Replaceable scanner; production implementation consumes raw legacy AdvData.
class BleScanner {
public:
    virtual ~BleScanner() = default;
    virtual void begin() = 0;
    virtual gravity::ScanRound scan() = 0;
};
class GravityBleScanner : public BleScanner {
public:
    void begin() override;
    gravity::ScanRound scan() override;
};

