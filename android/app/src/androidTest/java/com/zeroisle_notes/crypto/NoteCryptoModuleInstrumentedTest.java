package com.zeroisle_notes.crypto;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.nio.charset.StandardCharsets;

import javax.crypto.AEADBadTagException;

/**
 * 在真实 Android 运行时（模拟器/真机）验证 NoteCryptoModule 使用的 JCE AES-256-GCM 实现。
 * 这是设备运行时证据，不是 Jest 里 Node crypto 的替身。
 */
@RunWith(AndroidJUnit4.class)
public class NoteCryptoModuleInstrumentedTest {

    private static final byte[] ZERO_KEY = hex("0000000000000000000000000000000000000000000000000000000000000000");
    private static final byte[] ZERO_NONCE = hex("000000000000000000000000");

    @Test
    public void sha256_knownVector_matchesNist() throws Exception {
        byte[] digest = NoteCryptoModule.sha256Bytes("abc".getBytes(StandardCharsets.UTF_8));
        assertEquals(
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
                toHex(digest));
    }

    @Test
    public void hkdfSha256_recoveryDesignVector_matchesReference() throws Exception {
        byte[] ikm = new byte[30];
        for (int i = 0; i < ikm.length; i++) {
            ikm[i] = (byte) i;
        }
        byte[] salt = new byte[16];
        for (int i = 0; i < salt.length; i++) {
            salt[i] = (byte) i;
        }
        byte[] info = "zeroisle-note:v1:recovery-kek:user-123"
                .getBytes(StandardCharsets.UTF_8);
        byte[] derived = NoteCryptoModule.hkdfSha256Bytes(ikm, salt, info, 32);
        assertEquals(
                "e869f1570c130675bde1269575a8e31ed7d3287b964926655ed0462d53daadd1",
                toHex(derived));
    }

    @Test
    public void nistVector_emptyPlaintext_matchesTag() throws Exception {
        byte[] sealed = NoteCryptoModule.encryptBytes(ZERO_KEY, ZERO_NONCE, new byte[0], new byte[0]);
        assertEquals("530f8afbc74536b9a963b4f1c4cb738b", toHex(sealed));
    }

    @Test
    public void nistVector_16BytePlaintext_matchesCiphertextAndTag() throws Exception {
        byte[] sealed = NoteCryptoModule.encryptBytes(ZERO_KEY, ZERO_NONCE, new byte[16], new byte[0]);
        assertEquals(
                "cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919",
                toHex(sealed));
    }

    @Test
    public void roundTrip_withAad_returnsOriginalPlaintext() throws Exception {
        byte[] key = hex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
        byte[] nonce = hex("0102030405060708090a0b0c");
        byte[] aad = "zeroisle-note:v1:content:note-1".getBytes(StandardCharsets.UTF_8);
        byte[] plaintext = "零屿笔记 AES-GCM 往返".getBytes(StandardCharsets.UTF_8);

        byte[] sealed = NoteCryptoModule.encryptBytes(key, nonce, plaintext, aad);
        assertEquals(plaintext.length + 16, sealed.length);
        assertArrayEquals(plaintext, NoteCryptoModule.decryptBytes(key, nonce, sealed, aad));
    }

    @Test
    public void tamperedCiphertext_isRejected() throws Exception {
        byte[] key = hex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
        byte[] nonce = hex("0102030405060708090a0b0c");
        byte[] sealed = NoteCryptoModule.encryptBytes(
                key, nonce, "secret".getBytes(StandardCharsets.UTF_8), new byte[0]);
        sealed[0] ^= 0x01;
        assertDecryptFails(key, nonce, sealed, new byte[0]);
    }

    @Test
    public void truncatedTag_isRejected() throws Exception {
        byte[] key = hex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
        byte[] nonce = hex("0102030405060708090a0b0c");
        byte[] sealed = NoteCryptoModule.encryptBytes(
                key, nonce, "secret".getBytes(StandardCharsets.UTF_8), new byte[0]);
        byte[] truncated = new byte[sealed.length - 1];
        System.arraycopy(sealed, 0, truncated, 0, truncated.length);
        try {
            NoteCryptoModule.decryptBytes(key, nonce, truncated, new byte[0]);
            fail("截断 tag 必须认证失败");
        } catch (AEADBadTagException expected) {
            // expected
        }
    }

    @Test
    public void wrongKey_isRejected() throws Exception {
        byte[] key = hex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
        byte[] wrongKey = hex("ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100");
        byte[] nonce = hex("0102030405060708090a0b0c");
        byte[] sealed = NoteCryptoModule.encryptBytes(
                key, nonce, "secret".getBytes(StandardCharsets.UTF_8), new byte[0]);
        assertDecryptFails(wrongKey, nonce, sealed, new byte[0]);
    }

    @Test
    public void wrongAad_isRejected() throws Exception {
        byte[] key = hex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
        byte[] nonce = hex("0102030405060708090a0b0c");
        byte[] sealed = NoteCryptoModule.encryptBytes(
                key,
                nonce,
                "secret".getBytes(StandardCharsets.UTF_8),
                "zeroisle-note:v1:content:note-1".getBytes(StandardCharsets.UTF_8));
        assertDecryptFails(
                key,
                nonce,
                sealed,
                "zeroisle-note:v1:content:note-2".getBytes(StandardCharsets.UTF_8));
    }

    @Test
    public void nonceReuse_leaksEquality_butDifferentNonceDiffers() throws Exception {
        byte[] key = hex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
        byte[] plaintext = "same plaintext".getBytes(StandardCharsets.UTF_8);
        byte[] first = NoteCryptoModule.encryptBytes(
                key, hex("0102030405060708090a0b0c"), plaintext, new byte[0]);
        byte[] second = NoteCryptoModule.encryptBytes(
                key, hex("0c0b0a090807060504030201"), plaintext, new byte[0]);
        // 同明文不同 nonce 必须得到不同密文；同 nonce 复用会相同，JS 层以随机 nonce 规避。
        org.junit.Assert.assertFalse(java.util.Arrays.equals(first, second));
    }

    private static void assertDecryptFails(byte[] key, byte[] nonce, byte[] sealed, byte[] aad) {
        try {
            NoteCryptoModule.decryptBytes(key, nonce, sealed, aad);
            fail("认证失败场景必须抛 AEADBadTagException");
        } catch (AEADBadTagException expected) {
            // expected
        } catch (Exception other) {
            fail("应抛 AEADBadTagException，实际为 " + other.getClass().getName());
        }
    }

    private static byte[] hex(String value) {
        int length = value.length();
        byte[] out = new byte[length / 2];
        for (int i = 0; i < length; i += 2) {
            out[i / 2] = (byte) ((Character.digit(value.charAt(i), 16) << 4)
                    + Character.digit(value.charAt(i + 1), 16));
        }
        return out;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            builder.append(String.format("%02x", b & 0xff));
        }
        return builder.toString();
    }
}
