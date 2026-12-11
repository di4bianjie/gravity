#pragma once
#include "ApiClient.h"
#include <atomic>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

class HostNetwork {
public:
    struct Work {
        bool health = false;
        gravity::UploadKind kind = gravity::UploadKind::Legacy;
        uint32_t revision = 0;
        uint32_t generation = 0;
        uint32_t capturedAt = 0;
    };
    struct Completion {
        Work work;
        HealthResult health;
        gravity::EventResult event;
    };
    bool begin(const ConfigStore& config);
    bool submit(const Work& work, const std::string& payload = {});
    bool take(Completion& completion);
    bool idle() const { return task_ && state_.load() == Idle; }

private:
    static void run(void* self);
    enum State { Idle, Submitted, Done };
    std::atomic<int> state_{Idle};
    const ConfigStore* config_ = nullptr;
    TaskHandle_t task_ = nullptr;
    std::string payload_;
    Completion result_;
};
