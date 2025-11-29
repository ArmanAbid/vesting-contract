# Vesting Smart Contract for Cardano

A secure, on-chain **time-locked vesting protocol** built using **Aiken**  for distributing ADA and native tokens over a set period. This contract ensures that locked funds can only be released to the beneficiary according to a predefined schedule.


## Features

* **Immutable Schedule:** Schedule details (start time, duration, period length) are hashed and stored immutably on-chain.
* **Time-Locked Release:** Funds are released only after the required time periods have passed, validated against the transaction time range.
* **Partial Withdrawal:** Supports multiple withdrawals until the total vested amount is released.
* **Multi-Asset Support:** Handles both **ADA** and any custom **Native Tokens**.
* **Plutus V3 / Conway Era Compatible:** Built using the modern Aiken language for optimal efficiency and security.

---

## Prerequisites and Installation

To build the contract and run the off-chain logic, you need the following:

### Prerequisites

* **Node.js** (LTS version)
* **Aiken** (Installed via `aichk`)
* **Meshjs** 

### Installation Steps

1.  **Clone the repository:**
    ```bash
    git clone [https://github.com/armanabid/vesting-contract.git](https://github.com/armanabid/vesting-contract.git)
    cd vesting-contract
    ```
2.  **Build the Aiken Validator:**
    ```bash
    aiken build
    ```
3.  **Install Off-chain (JS) dependencies:**
    ```bash
    npm install
    ```

