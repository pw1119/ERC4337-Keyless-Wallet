const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ethers } = require('ethers');
const userOpBuilder = require('../aa/userOpBuilder');

const CIRCUITS_ROOT = process.env.ZK_CIRCUITS_ROOT || path.resolve(__dirname, '../../../zk-ecdsAA-main/circuits');
const PROOF_OUTPUT_DIR = process.env.ZK_PROOF_OUTPUT_DIR || path.resolve(__dirname, '../../../zk-ecdsAA-main/proofs');
const DEFAULT_NARGO = process.env.NARGO_BIN || 'D:\\tools\\noir\\0.6.0\\nargo.exe';

const AUTH_TYPES = {
  legacy: 0,
  ownership: 1,
  recovery: 2,
  inheritance: 3,
};

const CIRCUITS = {
  ownership: {
    name: 'ZK Ownership',
    type: 'zkecdsa',
    authType: AUTH_TYPES.ownership,
    path: path.join(CIRCUITS_ROOT, 'zkecdsa'),
    description: 'Proves a valid signature over userOpHash without exposing the controlling address.',
  },
  hash: {
    name: 'Identity Commitment Hash',
    type: 'hash',
    authType: AUTH_TYPES.legacy,
    path: path.join(CIRCUITS_ROOT, 'hash'),
    description: 'Computes Pedersen identity commitments for owner, guardians and beneficiaries.',
  },
  recovery: {
    name: 'ZK Social Recovery',
    type: 'recovery',
    authType: AUTH_TYPES.recovery,
    path: path.join(CIRCUITS_ROOT, 'recovery'),
    description: 'Proves guardian authority over a concrete recovery proposal without revealing the guardian address.',
  },
  inheritance: {
    name: 'ZK Inheritance',
    type: 'inheritance',
    authType: AUTH_TYPES.inheritance,
    path: path.join(CIRCUITS_ROOT, 'inheritance'),
    description: 'Proves beneficiary authority and inheritance condition satisfaction without revealing the beneficiary address.',
  },
};

function runCommand(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: process.platform === 'win32' });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', data => { stdout += data.toString(); });
    child.stderr.on('data', data => { stderr += data.toString(); });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(stderr || stdout || `${command} exited with code ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function listCircuits() {
  return Object.entries(CIRCUITS).map(([key, value]) => ({ key, ...value, available: fs.existsSync(value.path) }));
}

function getCircuit(key) {
  const circuit = CIRCUITS[key];
  if (!circuit) {
    throw new Error(`Unknown circuit: ${key}`);
  }
  return circuit;
}

function normalizeBytes32(value, fieldName) {
  if (!value || !ethers.isHexString(value, 32)) {
    throw new Error(`${fieldName} must be bytes32 hex`);
  }
  return value;
}

function normalizeField(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    throw new Error(`${fieldName} is required`);
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'string') {
    return value;
  }
  throw new Error(`${fieldName} must be a field-compatible value`);
}

function bytesToArray(value, expectedLength, fieldName) {
  const bytes = ethers.getBytes(value);
  if (bytes.length !== expectedLength) {
    throw new Error(`${fieldName} must be ${expectedLength} bytes`);
  }
  return Array.from(bytes);
}

function normalizeArray(value, expectedLength, fieldName) {
  if (Array.isArray(value)) {
    if (value.length !== expectedLength) {
      throw new Error(`${fieldName} must contain ${expectedLength} items`);
    }
    return value.map(item => Number(item));
  }
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    return normalizeArray(JSON.parse(value), expectedLength, fieldName);
  }
  return bytesToArray(value, expectedLength, fieldName);
}

function tomlValue(value) {
  if (Array.isArray(value)) {
    return `[${value.map(tomlValue).join(', ')}]`;
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'string') {
    // nargo 0.6 的 TOML 解析：0x 开头的 Field 必须是字符串，否则会按整数解析并溢出。
    if (value.startsWith('0x')) {
      return JSON.stringify(value);
    }
    if (/^-?[0-9]+$/.test(value)) {
      return value;
    }
    return JSON.stringify(value);
  }
  return JSON.stringify(value);
}

function writeProverToml(circuitPath, inputs) {
  const toml = Object.entries(inputs)
    .map(([key, value]) => `${key} = ${tomlValue(value)}`)
    .join('\n');
  const target = path.join(circuitPath, 'Prover.toml');
  fs.writeFileSync(target, `${toml}\n`, 'utf8');
  return target;
}

function readProofBytes(circuitKey) {
  const candidates = [
    path.join(PROOF_OUTPUT_DIR, `${circuitKey}.proof`),
    path.join(PROOF_OUTPUT_DIR, `${circuitKey}.bytes`),
    path.join(PROOF_OUTPUT_DIR, `${circuitKey}.hex`),
    path.join(CIRCUITS[circuitKey].path, 'proofs', `${circuitKey}.proof`),
    path.join(CIRCUITS[circuitKey].path, 'proofs', `${circuitKey}.hex`),
  ];

  for (const file of candidates) {
    if (!fs.existsSync(file)) {
      continue;
    }
    const data = fs.readFileSync(file);
    const text = data.toString('utf8').trim();
    if (/^(0x)?[0-9a-fA-F]+$/.test(text)) {
      return text.startsWith('0x') ? text : `0x${text}`;
    }
    return ethers.hexlify(data);
  }
  return '0x';
}

function messageHashOf(userOpHash) {
  const hash = normalizeBytes32(userOpHash, 'userOpHash');
  return ethers.hashMessage(ethers.getBytes(hash));
}

function buildOwnershipInputs({ identityCommitment, userOpHash, signature, publicKey }) {
  return {
    hashedAddr: normalizeField(identityCommitment, 'identityCommitment'),
    pub_key: normalizeArray(publicKey, 64, 'publicKey'),
    signature: normalizeArray(signature, 64, 'signature'),
    message_hash: bytesToArray(messageHashOf(userOpHash), 32, 'messageHash'),
  };
}

function buildRecoveryInputs({ guardianCommitment, newOwnerHash, userOpHash, signature, publicKey }) {
  return {
    guardianCommitment: normalizeField(guardianCommitment, 'guardianCommitment'),
    newOwnerHash: normalizeField(newOwnerHash, 'newOwnerHash'),
    pub_key: normalizeArray(publicKey, 64, 'publicKey'),
    signature: normalizeArray(signature, 64, 'signature'),
    message_hash: bytesToArray(messageHashOf(userOpHash), 32, 'messageHash'),
  };
}

function buildInheritanceInputs({ beneficiaryCommitment, inheritanceId = 0, deadline = 0, operationMode = 0, isRejected = 0, userOpHash, signature, publicKey }) {
  return {
    beneficiaryCommitment: normalizeField(beneficiaryCommitment, 'beneficiaryCommitment'),
    inheritanceId: normalizeField(inheritanceId, 'inheritanceId'),
    deadline: normalizeField(deadline, 'deadline'),
    operationMode: normalizeField(operationMode, 'operationMode'),
    isRejected: normalizeField(isRejected, 'isRejected'),
    pub_key: normalizeArray(publicKey, 64, 'publicKey'),
    signature: normalizeArray(signature, 64, 'signature'),
    message_hash: bytesToArray(messageHashOf(userOpHash), 32, 'messageHash'),
  };
}

function buildHashInputs({ addresses } = {}) {
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error('addresses array is required');
  }
  const fields = addresses.slice(0, 5).map((address, index) => {
    const value = normalizeField(address, `addresses[${index}]`);
    if (value.startsWith('0x')) {
      return value;
    }
    try {
      let hex = BigInt(value).toString(16);
      if (hex.length % 2 !== 0) {
        hex = `0${hex}`;
      }
      return `0x${hex}`;
    } catch {
      return value;
    }
  });
  while (fields.length < 5) {
    fields.push('0x00');
  }
  return { addresses: fields };
}

function buildInputs(circuitKey, params) {
  switch (circuitKey) {
    case 'ownership':
      return buildOwnershipInputs(params);
    case 'recovery':
      return buildRecoveryInputs(params);
    case 'inheritance':
      return buildInheritanceInputs(params);
    case 'hash':
      return buildHashInputs(params);
    default:
      throw new Error(`Circuit ${circuitKey} does not support input construction`);
  }
}

function encodeZkSignature({ authType, circuitKey = 'ownership', identityCommitment, proof }) {
  const circuit = getCircuit(circuitKey);
  return userOpBuilder.encodeSignature({
    authType: authType ?? circuit.authType,
    identityCommitment,
    proof: proof || '0x',
  });
}

function readProofFile(file) {
  if (!fs.existsSync(file)) {
    return '0x';
  }
  const data = fs.readFileSync(file);
  const text = data.toString('utf8').trim();
  if (/^(0x)?[0-9a-fA-F]+$/.test(text)) {
    return text.startsWith('0x') ? text : `0x${text}`;
  }
  return ethers.hexlify(data);
}

async function commitAddresses(addresses) {
  const circuit = CIRCUITS.hash;
  if (!fs.existsSync(circuit.path)) {
    throw new Error(`${circuit.name} circuit path does not exist: ${circuit.path}`);
  }
  const inputs = buildHashInputs({ addresses });
  const proverToml = writeProverToml(circuit.path, inputs);
  const nargo = process.env.NARGO_BIN || DEFAULT_NARGO;
  const result = await runCommand(nargo, ['execute', '--show-output'], circuit.path);
  const text = `${result.stdout}\n${result.stderr}`;
  const lines = text.split(/\r?\n/).filter((line) => /0x[0-9a-fA-F]{40,64}/.test(line));
  const commitments = [];
  for (const line of lines) {
    const matches = line.match(/(0x[0-9a-fA-F]{40,64})/g);
    if (matches) {
      commitments.push(matches[0]);
    }
  }
  if (commitments.length < addresses.length) {
    throw new Error('Failed to parse Pedersen commitments from nargo output');
  }
  return {
    commitments: commitments.slice(0, addresses.length),
    proverToml,
    rawOutput: text,
  };
}

async function generateProof({ circuitKey, inputs, encodeSignature = false, identityCommitment }) {
  const circuit = getCircuit(circuitKey);
  if (!fs.existsSync(circuit.path)) {
    throw new Error(`${circuit.name} circuit path does not exist: ${circuit.path}`);
  }
  const normalizedInputs = inputs?.message_hash ? inputs : buildInputs(circuitKey, inputs || {});

  if (process.env.ZK_PROVER_ENABLED !== 'true') {
    return {
      circuit: circuitKey,
      authType: circuit.authType,
      inputs: normalizedInputs,
      proof: '0x',
      signature: encodeSignature
        ? encodeZkSignature({
          circuitKey,
          identityCommitment: identityCommitment || normalizedInputs.hashedAddr || normalizedInputs.guardianCommitment || normalizedInputs.beneficiaryCommitment,
          proof: '0x',
        })
        : undefined,
      proverEnabled: false,
      note: 'ZK prover is disabled. Set ZK_PROVER_ENABLED=true and NARGO_BIN to the nargo 0.6 binary to generate real proofs.',
    };
  }

  const nargo = process.env.NARGO_BIN || DEFAULT_NARGO;
  const proverToml = writeProverToml(circuit.path, normalizedInputs);
  const proofsDir = path.join(circuit.path, 'proofs');
  fs.mkdirSync(proofsDir, { recursive: true });
  const proofName = `proof-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
  const proveResult = await runCommand(nargo, ['prove', proofName, 'main'], circuit.path);
  const proofFile = path.join(proofsDir, `${proofName}.proof`);
  const proof = readProofFile(proofFile);
  if (proof === '0x') {
    throw new Error('nargo prove completed but no proof file was produced');
  }

  return {
    circuit: circuitKey,
    authType: circuit.authType,
    inputs: normalizedInputs,
    proof,
    signature: encodeSignature
      ? encodeZkSignature({
        circuitKey,
        identityCommitment: identityCommitment || normalizedInputs.hashedAddr || normalizedInputs.guardianCommitment || normalizedInputs.beneficiaryCommitment,
        proof,
      })
      : undefined,
    proverEnabled: true,
    proverToml,
    proofFile,
    rawOutput: proveResult.stdout,
    rawProofOutput: proveResult.stderr,
    note: 'Proof generated by nargo 0.6 and encoded successfully.',
  };
}

module.exports = {
  AUTH_TYPES,
  listCircuits,
  getCircuit,
  buildOwnershipInputs,
  buildRecoveryInputs,
  buildInheritanceInputs,
  buildHashInputs,
  buildInputs,
  encodeZkSignature,
  generateProof,
  commitAddresses,
};
