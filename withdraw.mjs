import {
  deserializeAddress,
  resolveDataHash,
  deserializeDatum,
  unixTimeToEnclosingSlot,
  SLOT_CONFIG_NETWORK,
} from "@meshsdk/core";
import { mConStr0 } from "@meshsdk/common";
import {
  getTxBuilder,
  beneficiary_wallet,
  scriptAddr,
  scriptCbor,
  blockchainProvider,
} from "./common/common.mjs";

/**
 * Hash vesting schedule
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
 * Withdraw vested tokens from the contract
 */
async function withdrawVestedTokens(vestingUtxo, withdrawAmount, policyId, assetName) {
  const utxos = await beneficiary_wallet.getUtxos();
  const beneficiaryAddress = await beneficiary_wallet.getChangeAddress();
  const collateral = await beneficiary_wallet.getCollateral();

  if (!collateral || collateral.length === 0) {
    throw new Error("No collateral available. Run: node setup-collateral.mjs");
  }
  const collateralInput = collateral[0].input;
  const collateralOutput = collateral[0].output;
  const { pubKeyHash: beneficiaryPubKeyHash } = deserializeAddress(beneficiaryAddress);

  // Extract and Validate Datum

  const datum = deserializeDatum(vestingUtxo.output.plutusData);

  const startTime = parseInt(datum.fields[0].int);
  const durationPeriods = parseInt(datum.fields[1].int);
  const periodLengthMs = parseInt(datum.fields[2].int);
  const totalAmount = parseInt(datum.fields[3].int);
  const ownerPubKeyHash = datum.fields[4].bytes;
  const beneficiaryPubKeyHashFromDatum = datum.fields[5].bytes;
  const merkleRoot = datum.fields[6].bytes;
  const withdrawnAmount = parseInt(datum.fields[7].int);

  console.log("║            VESTING CONTRACT - CURRENT STATE            ║");
  console.log("\nSchedule:");
  console.log("Start Time:", new Date(startTime).toISOString());
  console.log("Duration:", durationPeriods, "periods");
  console.log("Period Length:", periodLengthMs / (24 * 60 * 60 * 1000), "days");
  console.log("Total Amount:", totalAmount.toLocaleString());
  console.log("Already Withdrawn:", withdrawnAmount.toLocaleString());
  console.log("Remaining:", (totalAmount - withdrawnAmount).toLocaleString());

  console.log("\nSecurity:");
  console.log("Merkle Root:", merkleRoot);
  console.log("Owner PKH:", ownerPubKeyHash);
  console.log("Beneficiary PKH:", beneficiaryPubKeyHashFromDatum);

  // Verify beneficiary matches
  if (beneficiaryPubKeyHash !== beneficiaryPubKeyHashFromDatum) {
    throw new Error(
      `Beneficiary mismatch!\nYour wallet: ${beneficiaryPubKeyHash}\nContract expects: ${beneficiaryPubKeyHashFromDatum}`
    );
  }
  console.log("Beneficiary verified");

  // Calculate Vested Amount

  const now = Date.now();
  const elapsed = now - startTime;
  const periodsElapsed = Math.floor(elapsed / periodLengthMs);
  const vestedPeriods = Math.min(periodsElapsed, durationPeriods);
  const vestedAmount = Math.floor((totalAmount * vestedPeriods) / durationPeriods);
  const availableAmount = vestedAmount - withdrawnAmount;

  console.log("\n Vesting Progress:");
  console.log("Current Time:", new Date(now).toISOString());
  console.log("Elapsed:", Math.floor(elapsed / (24 * 60 * 60 * 1000)), "days");
  console.log("Periods Elapsed:", vestedPeriods, "/", durationPeriods);
  console.log("Vested Amount:", vestedAmount.toLocaleString());
  console.log("Available to Withdraw:", availableAmount.toLocaleString());

  if (withdrawAmount > availableAmount) {
    throw new Error(
      `Cannot withdraw ${withdrawAmount.toLocaleString()}. Only ${availableAmount.toLocaleString()} available.`
    );
  }

  // Minimum withdrawal check
  const MIN_WITHDRAWAL = 1; // 1 token 
  if (withdrawAmount < MIN_WITHDRAWAL && withdrawAmount !== availableAmount) {
    throw new Error(
      `Withdrawal amount must be at least ${MIN_WITHDRAWAL} unless withdrawing all available funds`
    );
  }

  const newWithdrawnAmount = withdrawnAmount + withdrawAmount;
  const remainingAmount = totalAmount - newWithdrawnAmount;

  console.log("\nThis Withdrawal:");
  console.log("Withdrawing:", withdrawAmount.toLocaleString());
  console.log("New Total Withdrawn:", newWithdrawnAmount.toLocaleString());
  console.log("Remaining in Contract:", remainingAmount.toLocaleString());

  // Verify Merkle Root (Security Check)
  const scheduleHash = hashVestingSchedule(
    startTime,
    durationPeriods,
    periodLengthMs,
    totalAmount,
    ownerPubKeyHash,
    beneficiaryPubKeyHashFromDatum
  );

  console.log("\n Security Verification:");
  console.log("Computed Hash:", scheduleHash);
  console.log("Stored Root:  ", merkleRoot);

  if (scheduleHash !== merkleRoot) {
    throw new Error("SECURITY ALERT: Merkle verification failed! Parameters have been tampered with!");
  }
  console.log("Merkle verification passed - parameters are authentic");

  // Create Redeemer
  // For single schedule, merkle_proof is empty array
  const merkleProofList = [];
  const redeemer = mConStr0([withdrawAmount, merkleProofList]);

  // Set Validity Range
  const validFromTimeMs = Math.max(startTime, now - 60000); 
  const validUntilTimeMs = now + 600000; // 10 minutes in future

  console.log("\nTransaction Validity:");
  console.log("Valid From:", new Date(validFromTimeMs).toISOString());
  console.log("Valid Until:", new Date(validUntilTimeMs).toISOString());

  const invalidBefore = unixTimeToEnclosingSlot(
    validFromTimeMs,
    SLOT_CONFIG_NETWORK.preview
  );

  const invalidAfter = unixTimeToEnclosingSlot(
    validUntilTimeMs,
    SLOT_CONFIG_NETWORK.preview
  );

  console.log("Slot Range:", invalidBefore, "to", invalidAfter);

  // Filter Collateral from Available UTxOs

  const collateralTxHash = collateralInput.txHash;
  const collateralOutputIndex = collateralInput.outputIndex;

  const availableUtxos = utxos.filter(
    (utxo) =>
      !(
        utxo.input.txHash === collateralTxHash &&
        utxo.input.outputIndex === collateralOutputIndex
      )
  );

  if (availableUtxos.length === 0) {
    throw new Error("No UTxOs available for transaction fees.");
  }


  // Build Transaction

  const txBuilder = getTxBuilder();

  console.log("\n🔨 Building Transaction...");

  // Add the script input (spending from vesting contract)
  await txBuilder
    .spendingPlutusScript("V3")
    .txIn(
      vestingUtxo.input.txHash,
      vestingUtxo.input.outputIndex,
      vestingUtxo.output.amount,
      scriptAddr
    )
    .spendingReferenceTxInInlineDatumPresent()
    .spendingReferenceTxInRedeemerValue(redeemer)
    .txInScript(scriptCbor);

  console.log("Script input added");

  // Determine asset unit
  const isAda = !policyId || policyId === "lovelace";
  const assetUnit = isAda ? "lovelace" : policyId + assetName;

  // Add continuation output if there's remaining amount
  if (remainingAmount > 0) {
    console.log("Creating continuation output with", remainingAmount.toLocaleString());

    // Create continuation datum with same structure
    const continuationDatum = mConStr0([
      startTime,                      // start_time (unchanged)
      durationPeriods,                // duration_periods (unchanged)
      periodLengthMs,                 // period_length_ms (unchanged)
      totalAmount,                    // total_amount (unchanged)
      ownerPubKeyHash,                // owner (unchanged)
      beneficiaryPubKeyHashFromDatum, // beneficiary (unchanged)
      merkleRoot,                     // merkle_root (unchanged)
      newWithdrawnAmount,             // withdrawn_amount (UPDATED)
    ]);

    await txBuilder
      .txOut(scriptAddr, [
        {
          unit: assetUnit,
          quantity: remainingAmount.toString(),
        },
      ])
      .txOutInlineDatumValue(continuationDatum);

    console.log("Continuation output added");
  } else {
    console.log("Full withdrawal");
  }

  // Add beneficiary output
  await txBuilder.txOut(beneficiaryAddress, [
    {
      unit: assetUnit,
      quantity: withdrawAmount.toString(),
    },
  ]);

  console.log("Beneficiary output added");

  // Complete the transaction
  await txBuilder
    .txInCollateral(
      collateralInput.txHash,
      collateralInput.outputIndex,
      collateralOutput.amount,
      collateralOutput.address
    )
    .invalidBefore(invalidBefore)
    .invalidHereafter(invalidAfter)
    .requiredSignerHash(beneficiaryPubKeyHash)
    .changeAddress(beneficiaryAddress)
    .selectUtxosFrom(availableUtxos)
    .complete();

  console.log("Transaction built successfully");

  return txBuilder.txHex;
}

/**
 * Get UTXO by transaction hash
 */
async function getUtxoByTxHash(txHash) {
  const utxos = await blockchainProvider.fetchUTxOs(txHash);
  if (utxos.length === 0) {
    throw new Error("UTxO not found. Has the transaction been confirmed?");
  }
  return utxos[0];
}

async function main() {
  console.log("║         WITHDRAWAL             ║");

  // CONFIGURATION - MODIFY THIS FOR YOUR WITHDRAWAL

  const USE_CASE = "ADA"; 

  if (USE_CASE === "CNT") {
    // SYNTH Token Configuration
    const TX_HASH_FROM_DEPOSIT = "TX_HASH"; 
    const POLICY_ID = "POLICY_ID"; 
    const ASSET_NAME = "ASSET_NAME"; 
    const WITHDRAW_AMOUNT = 1_000_000;

    console.log("\nWithdrawal Configuration:");
    console.log("Transaction Hash:", TX_HASH_FROM_DEPOSIT);
    console.log("Policy ID:", POLICY_ID);
    console.log("Asset Name:", ASSET_NAME);
    console.log("Withdraw Amount:", WITHDRAW_AMOUNT.toLocaleString(), "SYNTH");

    try {
      console.log("\nFetching vesting UTXO...");
      const utxo = await getUtxoByTxHash(TX_HASH_FROM_DEPOSIT);
      console.log("Found vesting UTXO");

      const unsignedTx = await withdrawVestedTokens(
        utxo,
        WITHDRAW_AMOUNT,
        POLICY_ID,
        ASSET_NAME
      );

      console.log("\n✍️Signing transaction...");
      const signedTx = await beneficiary_wallet.signTx(unsignedTx);

      console.log("Submitting transaction...");
      const txHash = await beneficiary_wallet.submitTx(signedTx);

      console.log("║                  SUCCESS!                          ║");
      console.log("\nWithdrawal Successful!");
      console.log("Transaction Hash:", txHash);
      console.log(`https://preview.cardanoscan.io/transaction/${txHash}`);
      console.log("\nFor next withdrawal, update TX_HASH_FROM_DEPOSIT to:");
      console.log(`   "${txHash}"`);
      console.log("\nWait for confirmation before making another withdrawal");

    } catch (error) {
      throw error;
    }

  } else if (USE_CASE === "ADA") {
    const TX_HASH_FROM_DEPOSIT = "TX_HASH"; 
    const WITHDRAW_AMOUNT = 5_000_000; 

    console.log("\nWithdrawal Configuration:");
    console.log("Transaction Hash:", TX_HASH_FROM_DEPOSIT);
    console.log("Withdraw Amount:", WITHDRAW_AMOUNT / 1_000_000, "ADA");

    try {
      console.log("\nFetching vesting UTXO...");
      const utxo = await getUtxoByTxHash(TX_HASH_FROM_DEPOSIT);
      console.log("Found vesting UTXO");
      const unsignedTx = await withdrawVestedTokens(
        utxo,
        WITHDRAW_AMOUNT,
        null, 
        null  
      );

      console.log("\n✍️Signing transaction...");
      const signedTx = await beneficiary_wallet.signTx(unsignedTx);

      console.log("Submitting transaction...");
      const txHash = await beneficiary_wallet.submitTx(signedTx);

      console.log("║                   SUCCESS!                         ║");
      console.log("\nWithdrawal Successful!");
      console.log("Transaction Hash:", txHash);
      console.log(`https://preview.cardanoscan.io/transaction/${txHash}`);
      console.log("\nFor next withdrawal, update TX_HASH_FROM_DEPOSIT to:");
      console.log(`"${txHash}"`);

    } catch (error) {
      throw error;
    }
  }
}

main().catch((error) => {
  console.error("║                     ERROR                            ║");
  console.error("\nError:", error.message || error);
  if (error.data) {
    console.error("\nDetailed error:");
    console.error(JSON.stringify(error.data, null, 2));
  }
  process.exit(1);
});