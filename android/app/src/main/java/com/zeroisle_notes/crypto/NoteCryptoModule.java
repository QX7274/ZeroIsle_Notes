package com.zeroisle_notes.crypto;

import android.util.Base64;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.security.GeneralSecurityException;
import java.security.SecureRandom;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.security.MessageDigest;

/**
 * 笔记端到端加密的密码学原语（NA-EXT-06），与 iOS 的 NoteCryptoModule 同名同参。
 *
 * 只做三件事：CSPRNG 随机字节、AES-256-GCM 加密、AES-256-GCM 解密。
 * 密钥派生、信封格式、密钥层次全部留在 JS 服务层；原生侧不持密钥、不落盘、
 * 不写日志。所有参数与结果都是 base64，避免桥上的二进制编码歧义。
 *
 * 安全约束：
 * - GCM nonce 必须由调用方每次随机生成（12 字节），本模块拒绝已在同一次
 *   调用中复用 nonce 无法检测，因此 JS 层必须保证「一次加密一次 nonce」。
 * - GCM tag 固定 128 位；ciphertext 参数已包含 tag（JCE 的 doFinal 行为）。
 * - AAD 为空串时按空字节处理；解密失败统一 reject code=CRYPTO_AUTH_FAILED，
 *   不返回部分明文。
 */
public class NoteCryptoModule extends ReactContextBaseJavaModule {

    private static final String MODULE_NAME = "NoteCrypto";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;
    private static final int KEY_BYTES = 32;
    private static final int NONCE_BYTES = 12;
    private static final int MAX_RANDOM_BYTES = 1024;

    public NoteCryptoModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void randomBytes(double length, Promise promise) {
        int count = (int) length;
        if (count <= 0 || count > MAX_RANDOM_BYTES) {
            promise.reject("CRYPTO_INVALID_INPUT", "随机字节长度必须在 1-1024 之间");
            return;
        }
        byte[] bytes = new byte[count];
        new SecureRandom().nextBytes(bytes);
        promise.resolve(Base64.encodeToString(bytes, Base64.NO_WRAP));
    }

    @ReactMethod
    public void sha256(String dataBase64, Promise promise) {
        try {
            byte[] data = decodeOptional(dataBase64);
            promise.resolve(Base64.encodeToString(sha256Bytes(data), Base64.NO_WRAP));
        } catch (IllegalArgumentException error) {
            promise.reject("CRYPTO_INVALID_INPUT", error.getMessage(), error);
        } catch (GeneralSecurityException error) {
            promise.reject("CRYPTO_ERROR", "SHA-256 计算失败", error);
        }
    }

    @ReactMethod
    public void hkdfSha256(
            String ikmBase64,
            String saltBase64,
            String infoBase64,
            double length,
            Promise promise) {
        try {
            int outputLength = (int) length;
            if (length != Math.floor(length) || outputLength <= 0 || outputLength > 255 * 32) {
                promise.reject("CRYPTO_INVALID_INPUT", "HKDF 输出长度必须在 1-8160 之间");
                return;
            }
            byte[] ikm = decodeOptional(ikmBase64);
            byte[] salt = decodeOptional(saltBase64);
            byte[] info = decodeOptional(infoBase64);
            byte[] derived = hkdfSha256Bytes(ikm, salt, info, outputLength);
            promise.resolve(Base64.encodeToString(derived, Base64.NO_WRAP));
        } catch (IllegalArgumentException error) {
            promise.reject("CRYPTO_INVALID_INPUT", error.getMessage(), error);
        } catch (GeneralSecurityException error) {
            promise.reject("CRYPTO_ERROR", "HKDF 派生失败", error);
        }
    }

    public static byte[] sha256Bytes(byte[] data) throws GeneralSecurityException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        return digest.digest(data == null ? new byte[0] : data);
    }

    /** RFC 5869 HKDF-SHA256（Extract + Expand），使用 JCE HmacSHA256，兼容 minSdk 24。 */
    public static byte[] hkdfSha256Bytes(
            byte[] ikm,
            byte[] salt,
            byte[] info,
            int length) throws GeneralSecurityException {
        if (length <= 0 || length > 255 * 32) {
            throw new IllegalArgumentException("HKDF 输出长度不合法");
        }
        Mac mac = Mac.getInstance("HmacSHA256");
        byte[] actualSalt = salt == null || salt.length == 0 ? new byte[32] : salt;
        mac.init(new SecretKeySpec(actualSalt, "HmacSHA256"));
        byte[] prk = mac.doFinal(ikm == null ? new byte[0] : ikm);

        mac.init(new SecretKeySpec(prk, "HmacSHA256"));
        byte[] okm = new byte[length];
        byte[] previous = new byte[0];
        byte[] infoBytes = info == null ? new byte[0] : info;
        int offset = 0;
        int counter = 1;
        while (offset < length) {
            mac.update(previous);
            mac.update(infoBytes);
            mac.update((byte) counter);
            previous = mac.doFinal();
            int take = Math.min(previous.length, length - offset);
            System.arraycopy(previous, 0, okm, offset, take);
            offset += take;
            counter += 1;
        }
        return okm;
    }

    @ReactMethod
    public void encrypt(
            String keyBase64,
            String nonceBase64,
            String plaintextBase64,
            String aadBase64,
            Promise promise) {
        try {
            byte[] key = decode(keyBase64, "密钥");
            if (key.length != KEY_BYTES) {
                promise.reject("CRYPTO_INVALID_INPUT", "AES-256 密钥必须是 32 字节");
                return;
            }
            byte[] nonce = decode(nonceBase64, "nonce");
            if (nonce.length != NONCE_BYTES) {
                promise.reject("CRYPTO_INVALID_INPUT", "GCM nonce 必须是 12 字节");
                return;
            }
            byte[] plaintext = decode(plaintextBase64, "明文");
            byte[] aad = decodeOptional(aadBase64);

            byte[] sealed = encryptBytes(key, nonce, plaintext, aad);
            promise.resolve(Base64.encodeToString(sealed, Base64.NO_WRAP));
        } catch (IllegalArgumentException error) {
            promise.reject("CRYPTO_INVALID_INPUT", error.getMessage(), error);
        } catch (GeneralSecurityException error) {
            promise.reject("CRYPTO_ERROR", "加密失败", error);
        }
    }

    /** 纯字节实现，便于仪器测试直接验证 JCE AES-256-GCM。 */
    public static byte[] encryptBytes(
            byte[] key,
            byte[] nonce,
            byte[] plaintext,
            byte[] aad) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(
                Cipher.ENCRYPT_MODE,
                new SecretKeySpec(key, "AES"),
                new GCMParameterSpec(TAG_BITS, nonce));
        if (aad != null && aad.length > 0) {
            cipher.updateAAD(aad);
        }
        return cipher.doFinal(plaintext);
    }

    @ReactMethod
    public void decrypt(
            String keyBase64,
            String nonceBase64,
            String ciphertextBase64,
            String aadBase64,
            Promise promise) {
        try {
            byte[] key = decode(keyBase64, "密钥");
            if (key.length != KEY_BYTES) {
                promise.reject("CRYPTO_INVALID_INPUT", "AES-256 密钥必须是 32 字节");
                return;
            }
            byte[] nonce = decode(nonceBase64, "nonce");
            if (nonce.length != NONCE_BYTES) {
                promise.reject("CRYPTO_INVALID_INPUT", "GCM nonce 必须是 12 字节");
                return;
            }
            byte[] ciphertext = decode(ciphertextBase64, "密文");
            if (ciphertext.length < TAG_BITS / 8) {
                promise.reject("CRYPTO_INVALID_INPUT", "密文长度不足，缺少认证标签");
                return;
            }
            byte[] aad = decodeOptional(aadBase64);

            byte[] plaintext = decryptBytes(key, nonce, ciphertext, aad);
            promise.resolve(Base64.encodeToString(plaintext, Base64.NO_WRAP));
        } catch (AEADBadTagException error) {
            // 篡改、错密钥、错 AAD 都走这里；不区分原因，避免成为 oracle。
            promise.reject("CRYPTO_AUTH_FAILED", "密文认证失败", error);
        } catch (IllegalArgumentException error) {
            promise.reject("CRYPTO_INVALID_INPUT", error.getMessage(), error);
        } catch (GeneralSecurityException error) {
            promise.reject("CRYPTO_ERROR", "解密失败", error);
        }
    }

    /** 纯字节实现，便于仪器测试直接验证 JCE AES-256-GCM。 */
    public static byte[] decryptBytes(
            byte[] key,
            byte[] nonce,
            byte[] ciphertext,
            byte[] aad) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(
                Cipher.DECRYPT_MODE,
                new SecretKeySpec(key, "AES"),
                new GCMParameterSpec(TAG_BITS, nonce));
        if (aad != null && aad.length > 0) {
            cipher.updateAAD(aad);
        }
        return cipher.doFinal(ciphertext);
    }

    private static byte[] decode(String value, String label) {
        if (value == null) {
            throw new IllegalArgumentException(label + "不能为空");
        }
        try {
            return Base64.decode(value, Base64.NO_WRAP);
        } catch (IllegalArgumentException error) {
            throw new IllegalArgumentException(label + "不是合法 base64", error);
        }
    }

    private static byte[] decodeOptional(String value) {
        if (value == null || value.isEmpty()) {
            return new byte[0];
        }
        return decode(value, "AAD");
    }
}
