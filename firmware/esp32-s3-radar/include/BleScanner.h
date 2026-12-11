#pragma once
#include <GravityCore.h>
class PhysicalFeedback;
// Replaceable scanner; production implementation consumes raw legacy AdvData.
class BleScanner {
public:
    virtual ~BleScanner() = default;
    virtual void begin() = 0;
    virtual gravity::ScanRound scan() = 0;
};
class GravityBleScanner : public BleScanner {
public:
    struct PairState {
        uint32_t generation;
        uint32_t revoked;
        uint32_t rounds;
        uint32_t validRounds;
    };

    void begin() override;
    void begin(PhysicalFeedback& feedback);
    gravity::ScanRound scan() override;
    bool paired() const;
    PairState pairState() const;
    bool takePairedObservation(uint32_t generation, gravity::Observation& observation, uint32_t& capturedAt);
#ifdef GRAVITY_PHASE3_LAB
    void armRevokeReset(bool afterCommit);
    void suppressLabRevoke(bool suppress);
    unsigned scanStackLow() const;
#endif
    const gravity::Token& pairedToken() const;
};

