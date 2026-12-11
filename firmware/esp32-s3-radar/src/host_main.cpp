#include <Arduino.h>
#include "MainStateMachine.h"
MainStateMachine host;
// Set true only for Wi-Fi/HTTP health commissioning.
constexpr bool kHealthCheckOnly = false;
void setup() { Serial.begin(115200); host.begin(kHealthCheckOnly); }
void loop() { host.tick(); delay(5); }
