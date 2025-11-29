import { beneficiary_wallet } from "./common/common.mjs";

async function setupCollateral() {
  console.log("=== Setting Up Collateral ===\n");
  
  const beneficiaryAddress = await beneficiary_wallet.getChangeAddress();
  console.log("Beneficiary Address:", beneficiaryAddress);
  
  console.log("\nCreating 5 ADA collateral UTXO...");
  console.log("(This is required for Plutus script transactions)\n");
  
  try {
    const txHash = await beneficiary_wallet.createCollateral();
    
    console.log("Collateral created successfully!");
    console.log("Transaction Hash:", txHash);
    console.log("\nView on explorer:");
    console.log(`https://preview.cardanoscan.io/transaction/${txHash}`);
    console.log("\nWait 1-2 minutes for confirmation, then run withdraw.mjs");
    
  } catch (error) {
    console.error("\nError creating collateral:", error.message);
    
    if (error.message.includes("insufficient")) {
      console.log("\nMake sure your beneficiary wallet has at least 7 ADA");
      console.log("(5 ADA for collateral + 2 ADA for fees and min UTxO)");
    }
  }
}

setupCollateral();