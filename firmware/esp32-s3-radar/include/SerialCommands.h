#pragma once
#include <Arduino.h>
#include <functional>
#include <string>
class SerialCommands {
public:
    void tick(const std::function<void(const std::string&)>& handler);
private:
    std::string line_;
    bool discard_ = false;
};
