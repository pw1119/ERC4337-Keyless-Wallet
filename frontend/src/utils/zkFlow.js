import { ethers } from 'ethers';
import { zkAPI } from '../services/api';
import { signUserOpHash } from '../services/metamask';

const PENDING_KEY = 'anonaa_pending_zk_request';
const RESULT_KEY = 'anonaa_zk_signature_result';

const canUseStorage = () => typeof window !== 'undefined' && window.sessionStorage;

function parseStored(key) {
  if (!canUseStorage()) return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function savePendingZkRequest(payload) {
  const request = {
    id: payload.id || `${payload.source || 'unknown'}-${payload.proposalId || payload.transactionId || Date.now()}`,
    createdAt: new Date().toISOString(),
    ...payload,
  };
  if (canUseStorage()) {
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(request));
  }
  return request;
}

export function loadPendingZkRequest() {
  return parseStored(PENDING_KEY);
}

export function clearPendingZkRequest() {
  if (canUseStorage()) {
    window.sessionStorage.removeItem(PENDING_KEY);
  }
}

export function saveZkSignatureResult(payload) {
  const result = {
    createdAt: new Date().toISOString(),
    ...payload,
  };
  if (canUseStorage()) {
    window.sessionStorage.setItem(RESULT_KEY, JSON.stringify(result));
  }
  return result;
}

export function consumeZkSignatureResult(source) {
  const result = parseStored(RESULT_KEY);
  if (!result || (source && result.source !== source)) return null;
  if (canUseStorage()) {
    window.sessionStorage.removeItem(RESULT_KEY);
  }
  return result;
}

/**
 * 从 personal_sign 签名恢复公钥与 64 字节 r||s，供 Noir zkecdsa 电路使用。
 */
export function recoverUserOpSignature(userOpHash, signature) {
  const messageHash = ethers.hashMessage(ethers.getBytes(userOpHash));
  const address = ethers.recoverAddress(messageHash, signature);
  const publicKeyHex = ethers.SigningKey.recoverPublicKey(messageHash, signature);
  const publicKey = Array.from(ethers.getBytes(publicKeyHex).slice(1));
  const parsed = ethers.Signature.from(signature);
  const signature64 = ethers.getBytes(ethers.concat([parsed.r, parsed.s]));
  return {
    address,
    messageHash,
    publicKey,
    signature: Array.from(signature64),
  };
}

export function buildProofInputs(circuitKey, data, signed) {
  const base = {
    userOpHash: data.userOpHash,
    publicKey: signed.publicKey,
    signature: signed.signature,
  };
  if (circuitKey === 'recovery') {
    return {
      guardianCommitment: data.guardianCommitment,
      newOwnerHash: data.newOwnerHash,
      ...base,
    };
  }
  if (circuitKey === 'inheritance') {
    return {
      beneficiaryCommitment: data.beneficiaryCommitment,
      inheritanceId: data.inheritanceId ?? 0,
      deadline: data.deadline ?? 0,
      operationMode: data.operationMode ?? 0,
      isRejected: data.isRejected ?? 0,
      ...base,
    };
  }
  return {
    identityCommitment: data.identityCommitment,
    ...base,
  };
}

/**
 * 1. MetaMask personal_sign(userOpHash)
 * 2. 从签名恢复地址/公钥
 * 3. 查询该地址的 Pedersen 承诺，校验是否匹配链上角色
 */
export async function prepareRealZk({ userOpHash, expectedCommitment, account, onStage }) {
  if (!userOpHash) throw new Error('缺少 UserOperation Hash，无法签名');
  onStage?.('signing');
  const { signature, account: signer } = await signUserOpHash(userOpHash, account);
  const recovered = recoverUserOpSignature(userOpHash, signature);

  onStage?.('checking');
  let commitment = null;
  try {
    const res = await zkAPI.commit([recovered.address]);
    commitment = res.data?.commitments?.[0] || null;
  } catch {
    commitment = null;
  }
  if (expectedCommitment && commitment && commitment.toLowerCase() !== expectedCommitment.toLowerCase()) {
    throw new Error(
      `当前签名地址 ${recovered.address.slice(0, 6)}…${recovered.address.slice(-4)} 与该角色的 Pedersen 承诺不匹配，请在 MetaMask 切换到正确账户`
    );
  }
  return {
    ...recovered,
    signer,
    commitment,
    rawSignature: signature,
  };
}

/**
 * 调用后端 nargo 0.6 生成 UltraPlonk 证明，并返回已编码的 ZK signature。
 */
export async function generateRealZk({ circuitKey, data, signed, identityCommitment, onStage }) {
  onStage?.('proving');
  const inputs = buildProofInputs(circuitKey, data, signed);
  const res = await zkAPI.prove({
    circuitKey,
    encodeSignature: true,
    identityCommitment: identityCommitment
      || data.identityCommitment
      || data.guardianCommitment
      || data.beneficiaryCommitment,
    inputs,
  });
  if (!res.data?.proof || res.data.proof === '0x') {
    throw new Error(res.data?.note || '后端未返回有效证明，请确认 nargo 与 SRS 已配置');
  }
  return res.data;
}
