import nacl from "tweetnacl";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { decodeUTF8, encodeUTF8 } from "tweetnacl-util";
import { Platform } from "react-native";

const PREFIX = "x25519-v1:";
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
function bytes(s: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(s)) throw new Error("Invalid encoding");
  return Uint8Array.from(s.match(/../g)!, x => parseInt(x,16));
}
function publicBytes(key: string) {
  if (!/^x25519-v1:[0-9a-f]{64}$/.test(key)) throw new Error("Peer has no supported encryption key");
  const b = bytes(key.slice(PREFIX.length));
  // Reject low-order points (X25519 produces an all-zero shared secret).
  const probe = new Uint8Array(32).fill(42);
  if (nacl.scalarMult(probe,b).every(x => x === 0)) throw new Error("Invalid peer key");
  return b;
}
function nativeOnly() { if (Platform.OS === "web") throw new Error("Secure identity storage requires the native app"); }
function storageKey(username: string) { return "cryptic.e2ee.identity." + hex(decodeUTF8(username.trim().toLowerCase())); }
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export async function identity(username: string, create = false) {
  nativeOnly();
  const name = storageKey(username);
  let stored = await SecureStore.getItemAsync(name, options);
  if (!stored) {
    if (!create) throw new Error("Private key missing on this device. Do not reset or replace your identity.");
    stored = hex(await Crypto.getRandomBytesAsync(32));
    await SecureStore.setItemAsync(name, stored, options);
  }
  const pair = nacl.box.keyPair.fromSecretKey(bytes(stored));
  return { secretKey: pair.secretKey, publicKey: PREFIX + hex(pair.publicKey) };
}
type Account = {id:string; username:string; publicKey:string};
export async function assertIdentity(user: Account) {
  const local = await identity(user.username);
  if (local.publicKey !== user.publicKey) throw new Error("Account encryption key does not match this device");
  return local;
}
function pinName(user: Account, peerId: string) {
  return "cryptic.e2ee.pin." + hex(decodeUTF8(user.id + ":" + peerId));
}
export async function verifyPeer(user: Account, peerId: string, advertised: string, independentlyObtained: string) {
  await assertIdentity(user);
  publicBytes(advertised);
  if (advertised !== independentlyObtained.trim()) throw new Error("Public keys do not match. Do not send messages.");
  const name = pinName(user, peerId);
  const old = await SecureStore.getItemAsync(name,options);
  if (old && old !== advertised) throw new Error("Peer key changed; verification blocked. Contact support.");
  await SecureStore.setItemAsync(name, advertised, options);
}
async function verifiedPeer(user: Account, peerId: string, advertised: string) {
  const pinned = await SecureStore.getItemAsync(pinName(user,peerId),options);
  if (!pinned || pinned !== advertised) throw new Error("Verify the peer public key independently before messaging");
  return publicBytes(pinned);
}
export async function encryptMessage(user: Account, peerId: string, peerKey: string, conversationId: string, text: string) {
  const own = await assertIdentity(user);
  const peer = await verifiedPeer(user,peerId,peerKey);
  const nonce = await Crypto.getRandomBytesAsync(nacl.box.nonceLength);
  const payload = JSON.stringify({v:1, conversationId, senderId:user.id, recipientId:peerId, text});
  const cipher = nacl.box(decodeUTF8(payload),nonce,peer,own.secretKey);
  return `e2ee1.${hex(nonce)}.${hex(cipher)}`;
}
export async function decryptMessage(user: Account, peerId: string, peerKey: string, conversationId: string, senderId: string, envelope: string) {
  const own = await assertIdentity(user);
  const peer = await verifiedPeer(user,peerId,peerKey);
  if (!/^e2ee1\.[0-9a-f]{48}\.(?:[0-9a-f]{2}){16,}$/.test(envelope)) throw new Error("Legacy or invalid message");
  const [,n,c] = envelope.split(".");
  const opened = nacl.box.open(bytes(c),bytes(n),peer,own.secretKey);
  if (!opened) throw new Error("Message authentication failed");
  const p = JSON.parse(encodeUTF8(opened));
  const recipientId = senderId === user.id ? peerId : user.id;
  if (![user.id,peerId].includes(senderId) || p.v !== 1 || p.conversationId !== conversationId || p.senderId !== senderId || p.recipientId !== recipientId || typeof p.text !== "string") throw new Error("Message context mismatch");
  return p.text as string;
}
