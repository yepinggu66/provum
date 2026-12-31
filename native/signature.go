package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/pem"
)

// Verify the same in-memory bytes that will be decoded, before parsing any PXB metadata.
// The expected publisher key must come from an independent, trusted source.
func authenticate(data, sig, key []byte) {
	block, rest := pem.Decode(bytes.TrimSpace(key))
	must(block != nil && block.Type == "PUBLIC KEY" && len(bytes.TrimSpace(rest)) == 0 && !bytes.Contains(key, []byte("PRIVATE KEY")), "需要单个 SPKI PEM 公钥")
	pub, err := x509.ParsePKIXPublicKey(block.Bytes)
	k, ok := pub.(ed25519.PublicKey)
	must(err == nil && ok && len(k) == ed25519.PublicKeySize, "公钥不是 Ed25519")
	must(len(sig) == ed25519.SignatureSize && ed25519.Verify(k, data, sig), "签名验证失败")
}
