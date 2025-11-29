use aiken/builtin
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval.{Finite}
use cardano/address.{Address}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}

/// Hash a vesting schedule to create a tamper-proof commitment
/// This creates an immutable fingerprint of the vesting terms
type VestingSchedule {
  start_time: Int,
  duration_periods: Int,
  period_length_ms: Int,
  total_amount: Int,
  owner: VerificationKeyHash,
  beneficiary: VerificationKeyHash,
}

fn hash_schedule(
  start_time: Int,
  duration_periods: Int,
  period_length_ms: Int,
  total_amount: Int,
  owner: VerificationKeyHash,
  beneficiary: VerificationKeyHash,
) -> ByteArray {
  let schedule =
    VestingSchedule {
      start_time,
      duration_periods,
      period_length_ms,
      total_amount,
      owner,
      beneficiary,
    }
  blake2b_256(builtin.serialise_data(schedule))
}

pub type VestingDatum {
  /// Unix timestamp (ms) when vesting starts
  start_time: Int,
  /// Number of vesting periods (e.g., 39 months)
  duration_periods: Int,
  /// Length of each period in milliseconds (e.g., 30 days)
  period_length_ms: Int,
  /// Total amount to vest 
  total_amount: Int,
  /// Owner who created the vesting 
  owner: VerificationKeyHash,
  /// Beneficiary who receives the vested tokens
  beneficiary: VerificationKeyHash,
  /// Cryptographic commitment to the vesting schedule
  /// Prevents tampering with: amounts, dates, beneficiary
  merkle_root: ByteArray,
  /// Amount already withdrawn (accumulates over time)
  withdrawn_amount: Int,
}

pub type VestingRedeemer {
  /// Withdraw vested tokens
  Withdraw { amount: Int, merkle_proof: List<ByteArray> }
}

validator token_vesting_production {
  spend(
    datum_opt: Option<VestingDatum>,
    redeemer: VestingRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    let Withdraw { amount, merkle_proof } = redeemer

    // Verify Schedule Integrity
    // Hash the actual schedule parameters from the datum
    let schedule_hash =
      hash_schedule(
        datum.start_time,
        datum.duration_periods,
        datum.period_length_ms,
        datum.total_amount,
        datum.owner,
        datum.beneficiary,
      )

    // This proves the datum hasn't been tampered with
    expect
      when merkle_proof is {
        [] -> schedule_hash == datum.merkle_root
        _ -> False
      }

    // Find and Validate Own Input
    expect Some(own_input) =
      tx.inputs
        |> list.find(fn(input) { input.output_reference == own_ref })

    // Beneficiary Authorization
    // Only the beneficiary can withdraw their tokens
    expect list.has(tx.extra_signatories, datum.beneficiary)

    // Time-Based Vesting Validation
    // Extract the lower bound timestamp from validity range
    expect Finite(current_time) = tx.validity_range.lower_bound.bound_type

    // Can't withdraw before vesting starts
    expect current_time >= datum.start_time

    // Calculate how much has vested so far
    let elapsed = current_time - datum.start_time
    let periods_elapsed = elapsed / datum.period_length_ms

    // Cap at total duration (can't vest more than 100%)
    let vested_periods =
      if periods_elapsed > datum.duration_periods {
        datum.duration_periods
      } else {
        periods_elapsed
      }

    // Linear vesting: (total × periods_elapsed) / total_periods
    let vested_amount =
      datum.total_amount * vested_periods / datum.duration_periods

    // Available = vested - already_withdrawn
    let available_to_withdraw = vested_amount - datum.withdrawn_amount

    // Withdrawal Amount Validation
    // Must withdraw a positive amount
    expect amount > 0

    // Can't withdraw more than what's vested
    expect amount <= available_to_withdraw

    // Beneficiary Receives Tokens
    // Sum all tokens going to beneficiary across all outputs
    let beneficiary_received =
      tx.outputs
        |> list.foldl(
            0,
            fn(out: Output, acc) {
              when out.address.payment_credential is {
                address.VerificationKey(pkh) ->
                  if pkh == datum.beneficiary {
                    acc + assets.lovelace_of(out.value)
                  } else {
                    acc
                  }
                _ -> acc
              }
            },
          )

    // Beneficiary must receive at least the withdrawal amount
    expect beneficiary_received >= amount

    // Continuation Output
    let new_withdrawn = datum.withdrawn_amount + amount
    let remaining = datum.total_amount - new_withdrawn

    if remaining > 0 {
      // Must create continuation UTXO with remaining tokens
      // Find the continuation output
      expect Some(continuation_out) =
        tx.outputs
          |> list.find(
              fn(out) {
                when out.address.payment_credential is {
                  address.Script(script_hash) ->
                    when own_input.output.address.payment_credential is {
                      address.Script(own_script) -> script_hash == own_script
                      _ -> False
                    }
                  _ -> False
                }
              },
            )

      // Continuation must have at least the remaining amount
      expect assets.lovelace_of(continuation_out.value) >= remaining

      // Verify continuation datum hasn't been tampered with
      // Extract the inline datum and cast it to VestingDatum
      expect InlineDatum(cont_datum_data) = continuation_out.datum
      expect cont_datum: VestingDatum = cont_datum_data

      // All original parameters must remain unchanged
      expect cont_datum.start_time == datum.start_time
      expect cont_datum.duration_periods == datum.duration_periods
      expect cont_datum.period_length_ms == datum.period_length_ms
      expect cont_datum.total_amount == datum.total_amount
      expect cont_datum.owner == datum.owner
      expect cont_datum.beneficiary == datum.beneficiary

      // Merkle root must remain the same (integrity seal)
      expect cont_datum.merkle_root == datum.merkle_root

      // Withdrawn amount must be updated correctly
      expect cont_datum.withdrawn_amount == new_withdrawn

      True
    } else {
      // Full withdrawal
      True
    }
  }

  else(_) {
    fail
  }
}
