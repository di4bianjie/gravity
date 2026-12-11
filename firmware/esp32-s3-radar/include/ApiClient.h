#pragma once
#include "ConfigStore.h"
#include "HostProtocol.h"

struct HealthResult {
    int httpStatus = 0;
    gravity::http::Failure failure = gravity::http::Failure::None;
    bool healthy = false;
};

class ApiClient {
public:
    explicit ApiClient(const ConfigStore& config) : config_(config) {}
    HealthResult health();
    gravity::EventResult postEvents(const std::string& payload, gravity::UploadKind kind,
                                    uint32_t generation, uint32_t capturedAt);
private:
    const ConfigStore& config_;
};

