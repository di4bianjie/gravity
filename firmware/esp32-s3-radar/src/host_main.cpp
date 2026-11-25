#include <Arduino.h>
#include "MainStateMachine.h"
MainStateMachine host;
// This commissioning run performs health only. Restore false for normal Host operation.
constexpr bool kHealthCheckOnly = false;
void setup() { Serial.begin(115200); delay(1000); host.begin(kHealthCheckOnly); }
void loop() { host.tick(); delay(5); }
