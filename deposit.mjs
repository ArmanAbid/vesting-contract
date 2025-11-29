import { mConStr0 } from "@meshsdk/common";
import { deserializeAddress, resolveDataHash } from "@meshsdk/core";
import {
  getTxBuilder,
  owner_wallet,
  beneficiary_wallet,
  scriptAddr,
} from "./common/common.mjs";

/**
 * Hash vesting schedule parameters to create tamper-proof seal
 */

function hashVestingSchedule(
  startTime,
  durationPeriods,
  periodLengthMs,
  totalAmount,
  ownerPubKeyHash,
  beneficiaryPubKeyHash
) {
  const vestingData = mConStr0([
    startTime,
    durationPeriods,
    periodLengthMs,
    totalAmount,
    ownerPubKeyHash,
    beneficiaryPubKeyHash,
  ]);
  return resolveDataHash(vestingData);
}

/**
 * Create vesting transaction for native tokens
 * @param {string} policyId - Token policy ID (hex)
 * @param {string} assetName - Token asset name (hex)
 * @param {number} totalAmount - Total tokens to vest
 * @param {number} startTime - Unix timestamp (ms) when vesting starts
 * @param {number} durationPeriods - Number of vesting periods
 * @param {number} periodLengthMs - Length of each period in milliseconds
 */
async function createTokenVestingTx(
  policyId,
  assetName,
  totalAmount,
  startTime,
  durationPeriods,
  periodLengthMs
) {
  const utxos = await owner_wallet.getUtxos();
  const ownerAddress = await owner_wallet.getChangeAddress();
  const beneficiaryAddress = await beneficiary_wallet.getChangeAddress();

  const { pubKeyHash: ownerPubKeyHash } = deserializeAddress(ownerAddress);
  const { pubKeyHash: beneficiaryPubKeyHash } = deserializeAddress(beneficiaryAddress);

  console.log("\n=== Wallet Configuration ===");
  console.log("Owner Address:", ownerAddress);
  console.log("Owner PKH:", ownerPubKeyHash);
  console.log("Beneficiary Address:", beneficiaryAddress);
  console.log("Beneficiary PKH:", beneficiaryPubKeyHash);

  // Create cryptographic seal for vesting parameters
  const merkleRoot = hashVestingSchedule(
    startTime,
    durationPeriods,
    periodLengthMs,
    totalAmount,
    ownerPubKeyHash,
    beneficiaryPubKeyHash
  );

  console.log("\n=== Security ===");
  console.log("Merkle Root (Schedule Seal):", merkleRoot);
  console.log("Parameters are cryptographically locked");
  console.log("Any tampering will be detected and rejected");

  // Create inline datum
  const vestingDatum = mConStr0([
    startTime,              
    durationPeriods,        
    periodLengthMs,         
    totalAmount,            
    ownerPubKeyHash,        
    beneficiaryPubKeyHash,  
    merkleRoot,             
    0,                      
  ]);

  // Build the asset unit string
  const assetUnit = policyId + assetName;

  console.log("\n=== Token Information ===");
  console.log("Policy ID:", policyId);
  console.log("Asset Name:", assetName);
  console.log("Asset Unit:", assetUnit);
  console.log("Amount:", totalAmount);

  const txBuilder = getTxBuilder();

  // Send tokens to script address with inline datum
  await txBuilder
    .txOut(scriptAddr, [
      {
        unit: assetUnit,
        quantity: totalAmount.toString(),
      },
    ])
    .txOutInlineDatumValue(vestingDatum)
    .changeAddress(ownerAddress)
    .selectUtxosFrom(utxos)
    .complete();

  return txBuilder.txHex;
}

/**
 *  ADA vesting (lovelace)
 */
async function createAdaVestingTx(
  totalAmount,
  startTime,
  durationPeriods,
  periodLengthMs
) {
  const utxos = await owner_wallet.getUtxos();
  const ownerAddress = await owner_wallet.getChangeAddress();
  const beneficiaryAddress = await beneficiary_wallet.getChangeAddress();

  const { pubKeyHash: ownerPubKeyHash } = deserializeAddress(ownerAddress);
  const { pubKeyHash: beneficiaryPubKeyHash } = deserializeAddress(beneficiaryAddress);

  console.log("\n=== Wallet Configuration ===");
  console.log("Owner Address:", ownerAddress);
  console.log("Owner PKH:", ownerPubKeyHash);
  console.log("Beneficiary Address:", beneficiaryAddress);
  console.log("Beneficiary PKH:", beneficiaryPubKeyHash);

  const merkleRoot = hashVestingSchedule(
    startTime,
    durationPeriods,
    periodLengthMs,
    totalAmount,
    ownerPubKeyHash,
    beneficiaryPubKeyHash
  );

  console.log("\n=== Security ===");
  console.log("Merkle Root (Schedule Seal):", merkleRoot);
  console.log("Parameters are cryptographically locked");

  const vestingDatum = mConStr0([
    startTime,
    durationPeriods,
    periodLengthMs,
    totalAmount,
    ownerPubKeyHash,
    beneficiaryPubKeyHash,
    merkleRoot,
    0,
  ]);

  const txBuilder = getTxBuilder();

  await txBuilder
    .txOut(scriptAddr, [
      {
        unit: "lovelace",
        quantity: totalAmount.toString(),
      },
    ])
    .txOutInlineDatumValue(vestingDatum)
    .changeAddress(ownerAddress)
    .selectUtxosFrom(utxos)
    .complete();

  return txBuilder.txHex;
}

async function main() {
  console.log("║     PRODUCTION DEPOSIT        ║");
  console.log("\nScript Address:", scriptAddr);

  // CONFIGURATION 
  const USE_CASE = "ADA";

  if (USE_CASE === "CNT") {
    const POLICY_ID = "POLICY_ID";
    const ASSET_NAME = "NAME"; // in hex
    const TOTAL_AMOUNT = 39_000_000; 
    const DURATION_PERIODS = 39; //  months
    const PERIOD_LENGTH_MS = 30 * 24 * 60 * 60 * 1000; // 30 days in milliseconds

    // Start vesting in 1 minute from now
    const startTime = new Date();
    startTime.setMinutes(startTime.getMinutes() + 1);

    console.log("\n=== SYNTH Token Vesting Configuration ===");
    console.log("Policy ID:", POLICY_ID);
    console.log("Asset Name:", ASSET_NAME);
    console.log("Total Amount:", TOTAL_AMOUNT.toLocaleString(), "SYNTH");
    console.log("Duration:", DURATION_PERIODS, "periods");
    console.log("Period Length:", PERIOD_LENGTH_MS / (24 * 60 * 60 * 1000), "days");
    console.log("Unlock per Period:", (TOTAL_AMOUNT / DURATION_PERIODS).toLocaleString(), "SYNTH");
    console.log("Start Time:", startTime.toISOString());
    console.log("\n⚠️  Make sure you have enough SYNTH tokens in your wallet!");

    const unsignedTx = await createTokenVestingTx(
      POLICY_ID,
      ASSET_NAME,
      TOTAL_AMOUNT,
      startTime.getTime(),
      DURATION_PERIODS,
      PERIOD_LENGTH_MS
    );

    console.log("\nTransaction built successfully");
    console.log("Signing transaction...");
    const signedTx = await owner_wallet.signTx(unsignedTx);

    console.log("Submitting transaction...");
    const txHash = await owner_wallet.submitTx(signedTx);

    console.log("║                  SUCCESS!                           ║");
    console.log("\nTransaction Hash:", txHash);
    console.log(`https://preview.cardanoscan.io/transaction/${txHash}`);
    console.log("\nIMPORTANT - Save this information:");
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log("TX_HASH:", txHash);
    console.log("TOTAL_VESTING:", TOTAL_AMOUNT.toLocaleString(), "SYNTH");
    console.log("MONTHLY_UNLOCK:", (TOTAL_AMOUNT / DURATION_PERIODS).toLocaleString(), "SYNTH");
    console.log("FIRST_UNLOCK:", new Date(startTime.getTime() + PERIOD_LENGTH_MS).toISOString());
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log("\nSecurity Features Enabled:");
    console.log("Merkle root verification (tamper-proof)");
    console.log("Time-based linear vesting");
    console.log("Beneficiary signature required");
    console.log("Continuation output validation");

  } else if (USE_CASE === "ADA") {
    const TOTAL_AMOUNT = 20_000_000; 
    const DURATION_PERIODS = 4;
    const PERIOD_LENGTH_MS = 60_000; 

    const startTime = new Date();
    startTime.setSeconds(startTime.getSeconds() + 30);

    console.log("\n=== ADA Vesting Configuration  ===");
    console.log("Total Amount:", TOTAL_AMOUNT / 1_000_000, "ADA");
    console.log("Duration:", DURATION_PERIODS, "periods");
    console.log("Period Length:", PERIOD_LENGTH_MS / 1000, "seconds");
    console.log("Unlock per Period:", TOTAL_AMOUNT / DURATION_PERIODS / 1_000_000, "ADA");
    console.log("Start Time:", startTime.toISOString());

    const unsignedTx = await createAdaVestingTx(
      TOTAL_AMOUNT,
      startTime.getTime(),
      DURATION_PERIODS,
      PERIOD_LENGTH_MS
    );

    console.log("\nTransaction built successfully");
    console.log("Signing transaction...");
    const signedTx = await owner_wallet.signTx(unsignedTx);

    console.log("Submitting transaction...");
    const txHash = await owner_wallet.submitTx(signedTx);

    console.log("║                  SUCCESS!                           ║");
    console.log("\nTransaction Hash:", txHash);
    console.log(`https://preview.cardanoscan.io/transaction/${txHash}`);
    console.log("\nSave this TX_HASH for withdrawal:", txHash);
  }
}

main().catch((error) => {
  console.error("║                    ERROR                            ║");
  console.error("\nError:", error.message);

  if (error.data) {
    console.error("\nDetailed error:");
    console.error(JSON.stringify(error.data, null, 2));
  }
  process.exit(1);
});