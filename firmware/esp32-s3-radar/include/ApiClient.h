#pragma once
#include <Arduino.h>
#include <GravityCore.h>

struct EventResult { int httpStatus = 0; gravity::Reply reply; };

struct HealthResult {
    int httpStatus = 0;
    bool healthy = false;
};

class ApiClient {
public:
    explicit ApiClient(const String& baseUrl) : baseUrl_(baseUrl) {}
    HealthResult health(bool verbose = false);
    EventResult postEvents(const std::string& payload, const String& deviceToken);
private:
    String baseUrl_;
};

