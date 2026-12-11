#pragma once

class FeedbackLed {
public:
    void begin();
    bool write(bool on);
    bool isRgb() const;
    const char* level() const;

private:
    bool ready_ = false;
    bool on_ = false;
    bool fault_ = false;
};
