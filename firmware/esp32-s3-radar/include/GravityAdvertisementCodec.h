#pragma once
#include <GravityCore.h>
class GravityAdvertisementCodec {
public:
    virtual ~GravityAdvertisementCodec() = default;
    virtual bool decode(const uint8_t* advertisement, size_t size, gravity::Token& token) const = 0;
};
class GravityV1Codec : public GravityAdvertisementCodec {
public:
    bool decode(const uint8_t* data,size_t size,gravity::Token& token) const override {
        return gravity::decode(data,size,token);
    }
};
