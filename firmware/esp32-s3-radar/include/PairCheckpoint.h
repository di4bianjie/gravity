#pragma once
#include <BleRevocation.h>

namespace gravity {
// Serialized by the BLE callback. The display may be invalidated at prepare(),
// but a new generation or its CLEAR is publishable only after commit().
class PairCheckpoint {
public:
    bool restore(uint64_t record) {
        if (uint32_t(record) > uint32_t(record >> 32)) return false;
        order_ = PairOrder(record);
        restored_ = order_.active();
        valid_ = true;
        return true;
    }
    bool prepare(PairMessage message) {
        if (!valid_ || saving_) return false;
        candidate_ = order_;
        saving_ = candidate_.apply(message);
        return saving_;
    }
    uint64_t candidate() const { return candidate_.checkpoint(); }
    void commit(bool ok) {
        if (!saving_) return;
        saving_ = false;
        if (ok) order_ = candidate_;
        else valid_ = false;
    }
    uint32_t active() const {
        return valid_ && !saving_ && order_.active() != restored_ ? order_.active() : 0;
    }
    uint32_t revoked() const { return valid_ && !saving_ ? order_.revoked() : 0; }
private:
    PairOrder order_, candidate_;
    uint32_t restored_ = 0;
    bool valid_ = false, saving_ = false;
};
}
