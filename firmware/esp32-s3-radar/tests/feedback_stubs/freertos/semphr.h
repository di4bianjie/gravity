#pragma once
#include "FreeRTOS.h"
#include <cassert>

struct StaticSemaphore_t { bool held; };
using SemaphoreHandle_t = StaticSemaphore_t*;
inline SemaphoreHandle_t xSemaphoreCreateMutexStatic(StaticSemaphore_t* storage) { return storage; }
inline void xSemaphoreTake(SemaphoreHandle_t lock, TickType_t) { assert(!lock->held); lock->held = true; }
inline void xSemaphoreGive(SemaphoreHandle_t lock) { assert(lock->held); lock->held = false; }
