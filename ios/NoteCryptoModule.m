#import <React/RCTBridgeModule.h>

/**
 * Swift 的 NoteCryptoModule 没有 RCT_EXPORT_MODULE 宏可自动注册，
 * 用本 shim 把它挂到 RN 模块表；方法签名必须与 NoteCryptoModule.swift 的
 * @objc selector 逐段一致。
 */
@interface RCT_EXTERN_MODULE(NoteCrypto, NSObject)

RCT_EXTERN_METHOD(randomBytes:(nonnull NSNumber *)length
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(sha256:(NSString *)dataBase64
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(hkdfSha256:(NSString *)ikmBase64
                  saltBase64:(NSString *)saltBase64
                  infoBase64:(NSString *)infoBase64
                  length:(nonnull NSNumber *)length
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(encrypt:(NSString *)keyBase64
                  nonceBase64:(NSString *)nonceBase64
                  plaintextBase64:(NSString *)plaintextBase64
                  aadBase64:(NSString *)aadBase64
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(decrypt:(NSString *)keyBase64
                  nonceBase64:(NSString *)nonceBase64
                  ciphertextBase64:(NSString *)ciphertextBase64
                  aadBase64:(NSString *)aadBase64
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
