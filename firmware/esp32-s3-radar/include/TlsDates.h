#pragma once
#include <ctime>
#include <mbedtls/x509_crt.h>

namespace gravity {
using VerifiedTime = std::time_t (*)();
// mbedTLS authenticates the chain and DNS name. This callback only adds date flags.
int verifyCertificateDates(void* context, mbedtls_x509_crt* certificate, int depth, uint32_t* flags);
}
