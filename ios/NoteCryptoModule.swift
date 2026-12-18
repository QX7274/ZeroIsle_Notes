import Foundation
import CryptoKit
import Security

/**
 * 笔记端到端加密的密码学原语（NA-EXT-06），与 Android 的 NoteCryptoModule.java
 * 同名同参。
 *
 * 只提供 CSPRNG 随机字节与 AES-256-GCM 加解密；密钥层次、信封格式、密钥派生
 * 全部留在 JS 层。原生侧不持密钥、不落盘、不写日志。
 *
 * GCM 密文约定：返回/接收 `ciphertext || tag`（tag 固定 16 字节），与 Android
 * JCE 的 doFinal 输出一致，保证同一信封可在两端互解。
 */
@objc(NoteCrypto)
class NoteCryptoModule: NSObject {

    private static let keyBytes = 32
    private static let nonceBytes = 12
    private static let tagBytes = 16

    @objc func randomBytes(
        _ length: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let count = length.intValue
        guard count > 0, count <= 1024 else {
            reject("CRYPTO_INVALID_INPUT", "随机字节长度必须在 1-1024 之间", nil)
            return
        }
        var bytes = [UInt8](repeating: 0, count: count)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        guard status == errSecSuccess else {
            reject("CRYPTO_ERROR", "安全随机数生成失败", nil)
            return
        }
        resolve(Data(bytes).base64EncodedString())
    }

    @objc func sha256(
        _ dataBase64: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        do {
            let data = try Self.decodeOptional(dataBase64)
            let digest = SHA256.hash(data: data)
            resolve(Data(digest).base64EncodedString())
        } catch let error as NoteCryptoInputError {
            reject("CRYPTO_INVALID_INPUT", error.message, nil)
        } catch {
            reject("CRYPTO_ERROR", "SHA-256 计算失败", error)
        }
    }

    @objc func hkdfSha256(
        _ ikmBase64: String,
        saltBase64: String,
        infoBase64: String,
        length: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let outputLength = length.intValue
        guard
            Double(outputLength) == length.doubleValue,
            outputLength > 0,
            outputLength <= 255 * 32
        else {
            reject("CRYPTO_INVALID_INPUT", "HKDF 输出长度必须在 1-8160 之间", nil)
            return
        }
        do {
            let ikm = try Self.decodeOptional(ikmBase64)
            let salt = try Self.decodeOptional(saltBase64)
            let info = try Self.decodeOptional(infoBase64)
            let derived = HKDF<SHA256>.deriveKey(
                inputKeyMaterial: SymmetricKey(data: ikm),
                salt: salt,
                info: info,
                outputByteCount: outputLength
            )
            let material = derived.withUnsafeBytes { Data($0) }
            resolve(material.base64EncodedString())
        } catch let error as NoteCryptoInputError {
            reject("CRYPTO_INVALID_INPUT", error.message, nil)
        } catch {
            reject("CRYPTO_ERROR", "HKDF 派生失败", error)
        }
    }

    @objc func encrypt(
        _ keyBase64: String,
        nonceBase64: String,
        plaintextBase64: String,
        aadBase64: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        do {
            let keyData = try Self.decode(keyBase64, label: "密钥")
            guard keyData.count == Self.keyBytes else {
                reject("CRYPTO_INVALID_INPUT", "AES-256 密钥必须是 32 字节", nil)
                return
            }
            let nonceData = try Self.decode(nonceBase64, label: "nonce")
            guard nonceData.count == Self.nonceBytes else {
                reject("CRYPTO_INVALID_INPUT", "GCM nonce 必须是 12 字节", nil)
                return
            }
            let plaintext = try Self.decode(plaintextBase64, label: "明文")
            let aad = try Self.decodeOptional(aadBase64)

            let key = SymmetricKey(data: keyData)
            let nonce = try AES.GCM.Nonce(data: nonceData)
            let sealed = try AES.GCM.seal(
                plaintext,
                using: key,
                nonce: nonce,
                authenticating: aad
            )
            var combined = sealed.ciphertext
            combined.append(sealed.tag)
            resolve(combined.base64EncodedString())
        } catch let error as NoteCryptoInputError {
            reject("CRYPTO_INVALID_INPUT", error.message, nil)
        } catch {
            reject("CRYPTO_ERROR", "加密失败", error)
        }
    }

    @objc func decrypt(
        _ keyBase64: String,
        nonceBase64: String,
        ciphertextBase64: String,
        aadBase64: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let keyData: Data
        let nonceData: Data
        let combined: Data
        let aad: Data
        do {
            keyData = try Self.decode(keyBase64, label: "密钥")
            guard keyData.count == Self.keyBytes else {
                reject("CRYPTO_INVALID_INPUT", "AES-256 密钥必须是 32 字节", nil)
                return
            }
            nonceData = try Self.decode(nonceBase64, label: "nonce")
            guard nonceData.count == Self.nonceBytes else {
                reject("CRYPTO_INVALID_INPUT", "GCM nonce 必须是 12 字节", nil)
                return
            }
            combined = try Self.decode(ciphertextBase64, label: "密文")
            guard combined.count >= Self.tagBytes else {
                reject("CRYPTO_INVALID_INPUT", "密文长度不足，缺少认证标签", nil)
                return
            }
            aad = try Self.decodeOptional(aadBase64)
        } catch let error as NoteCryptoInputError {
            reject("CRYPTO_INVALID_INPUT", error.message, nil)
            return
        } catch {
            reject("CRYPTO_ERROR", "解密参数解析失败", error)
            return
        }

        do {
            let key = SymmetricKey(data: keyData)
            let nonce = try AES.GCM.Nonce(data: nonceData)
            let box = try AES.GCM.SealedBox(
                nonce: nonce,
                ciphertext: Data(combined.dropLast(Self.tagBytes)),
                tag: Data(combined.suffix(Self.tagBytes))
            )
            let plaintext = try AES.GCM.open(box, using: key, authenticating: aad)
            resolve(plaintext.base64EncodedString())
        } catch {
            // 篡改、错密钥、错 AAD 都走这里；不区分原因，避免成为 oracle。
            reject("CRYPTO_AUTH_FAILED", "密文认证失败", error)
        }
    }

    private static func decode(_ value: String, label: String) throws -> Data {
        guard let data = Data(base64Encoded: value) else {
            throw NoteCryptoInputError(message: "\(label)不是合法 base64")
        }
        return data
    }

    private static func decodeOptional(_ value: String) throws -> Data {
        if value.isEmpty {
            return Data()
        }
        return try decode(value, label: "AAD")
    }
}

private struct NoteCryptoInputError: Error {
    let message: String
}
