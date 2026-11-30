#![cfg_attr(not(feature = "std"), no_std)]
//! DealLog — audit-trail contract for MandateMart Verified.
//!
//! Records every completed deal between two verified Concordium agents:
//! buyer badge, seller badge, amount, settlement asset, and the hash of the
//! HSK receipt transaction (the EIP-3009 payment receipt that settled the
//! deal on HSK testnet). Only the contract owner (the gateway's Concordium
//! account) can record deals. Anyone can read the log.
//!
//! Build (needs cargo-concordium + wasm32v1-none):
//!   cargo concordium build -e --out deal_log.wasm.v1
//! Deploy + init (needs funded testnet account in concordium-client):
//!   concordium-client module deploy deal_log.wasm.v1 --sender <account>
//!   concordium-client contract init <module-ref> --contract deal_log --sender <account>
//! Record a deal:
//!   concordium-client contract update <instance> --entrypoint recordDeal \
//!       --parameter-json <params.json> --sender <account>

use concordium_std::*;

/// One completed deal, stored on-chain.
#[derive(Serial, Deserial, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct Deal {
    /// Buyer agent badge — CIS-8004 token address as shown by the registry,
    /// e.g. "<12802,0>/<token-id>".
    pub buyer_badge: String,
    /// Seller agent badge, same format.
    pub seller_badge: String,
    /// Amount in micro-units of the settlement asset (6 decimals).
    pub amount_micro: u64,
    /// Settlement asset label, e.g. "mUSDC/HSK" or "EUROe/CCD".
    pub asset: String,
    /// 32-byte hash of the settlement receipt (HSK receipt tx hash for the
    /// mandate leg; x402 payment payload hash for the Concordium leg).
    pub receipt_hash: [u8; 32],
    /// Chain slot time when the deal was recorded.
    pub timestamp: Timestamp,
}

/// Parameters for `recordDeal`.
#[derive(Serial, Deserial, SchemaType)]
pub struct RecordDealParams {
    pub buyer_badge: String,
    pub seller_badge: String,
    pub amount_micro: u64,
    pub asset: String,
    pub receipt_hash: [u8; 32],
}

/// Events emitted by this contract.
#[derive(Serial, SchemaType)]
pub enum DealEvent {
    DealRecorded {
        deal_id: u64,
    },
}

/// Contract errors.
#[derive(Debug, PartialEq, Eq, Reject, Serial, SchemaType)]
pub enum DealLogError {
    /// Failed to parse the parameter.
    #[from(ParseError)]
    ParseParams,
    /// Failed to log the event.
    #[from(LogError)]
    LogError,
    /// Sender is not the contract owner.
    NotOwner,
}

/// Contract state: append-only deal log.
#[derive(Serial, DeserialWithState)]
pub struct State {
    /// Only this account may record deals (the gateway's account).
    pub owner: AccountAddress,
    /// Number of deals recorded so far; also the next deal id.
    pub deal_count: u64,
    /// deal_id -> Deal.
    pub deals: StateMap<u64, Deal>,
}

/// Create the log. The init origin becomes the owner.
#[init(contract = "deal_log", event = "DealEvent")]
fn init(ctx: &InitContext, state_builder: &mut StateBuilder) -> InitResult<State> {
    Ok(State {
        owner: ctx.init_origin(),
        deal_count: 0,
        deals: state_builder.new_map(),
    })
}

/// Record one completed deal. Only the owner may call this.
#[receive(
    contract = "deal_log",
    name = "recordDeal",
    parameter = "RecordDealParams",
    error = "DealLogError",
    mutable,
    enable_logger
)]
fn record_deal(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> Result<(), DealLogError> {
    let sender = ctx.sender();
    ensure!(
        sender.matches_account(&host.state().owner),
        DealLogError::NotOwner
    );
    let params: RecordDealParams = ctx.parameter_cursor().get()?;
    let deal_id = host.state().deal_count;
    let deal = Deal {
        buyer_badge: params.buyer_badge,
        seller_badge: params.seller_badge,
        amount_micro: params.amount_micro,
        asset: params.asset,
        receipt_hash: params.receipt_hash,
        timestamp: ctx.metadata().slot_time(),
    };
    let _ = host.state_mut().deals.insert(deal_id, deal);
    host.state_mut().deal_count += 1;
    logger.log(&DealEvent::DealRecorded { deal_id })?;
    Ok(())
}

/// Number of deals recorded.
#[receive(contract = "deal_log", name = "dealCount", return_value = "u64")]
fn deal_count(
    _ctx: &ReceiveContext,
    host: &Host<State>,
) -> ReceiveResult<u64> {
    Ok(host.state().deal_count)
}

/// One deal by id, or `None` when the id does not exist.
#[receive(
    contract = "deal_log",
    name = "getDeal",
    parameter = "u64",
    return_value = "Option<Deal>",
    error = "DealLogError"
)]
fn get_deal(
    ctx: &ReceiveContext,
    host: &Host<State>,
) -> Result<Option<Deal>, DealLogError> {
    let deal_id: u64 = ctx.parameter_cursor().get()?;
    Ok(host.state().deals.get(&deal_id).map(|deal| deal.clone()))
}

#[concordium_cfg_test]
mod tests {
    use super::*;
    use concordium_std::test_env::TestEnv;

    fn make_host(owner: AccountAddress) -> ExternHost<State> {
        let mut state_builder = StateBuilder::open(ExternStateApi::open());
        ExternHost {
            state: State {
                owner,
                deal_count: 0,
                deals: state_builder.new_map(),
            },
            state_builder,
        }
    }

    fn sample_params() -> RecordDealParams {
        RecordDealParams {
            buyer_badge: "<12802,0>/1".to_string(),
            seller_badge: "<12802,0>/2".to_string(),
            amount_micro: 100_000,
            asset: "mUSDC/HSK".to_string(),
            receipt_hash: [0xabu8; 32],
        }
    }

    #[concordium_test]
    /// A deal can be recorded by the owner and read back.
    fn test_record_and_read() {
        let owner = AccountAddress([0u8; 32]);
        TestEnv
            .set_receive_sender(Address::Account(owner))
            .set_receive_owner(owner)
            .set_parameter(0, &to_bytes(&sample_params()))
            .set_slot_time(Timestamp::from_timestamp_millis(1_000));
        let mut host = make_host(owner);
        let mut logger = Logger::default();
        let ctx: ReceiveContext = ExternContext::default();
        let result = record_deal(&ctx, &mut host, &mut logger);
        claim!(result.is_ok(), "recordDeal should succeed for the owner");
        claim_eq!(host.state().deal_count, 1, "one deal recorded");
        let stored = host.state().deals.get(&0).expect("deal 0 exists");
        claim_eq!(stored.amount_micro, 100_000, "amount stored");
        claim_eq!(stored.asset, "mUSDC/HSK", "asset stored");
        claim_eq!(stored.buyer_badge, "<12802,0>/1", "buyer badge stored");
    }

    #[concordium_test]
    /// A non-owner cannot record a deal.
    fn test_record_rejected_for_non_owner() {
        let owner = AccountAddress([0u8; 32]);
        let other = AccountAddress([1u8; 32]);
        TestEnv
            .set_receive_sender(Address::Account(other))
            .set_receive_owner(owner)
            .set_parameter(0, &to_bytes(&sample_params()))
            .set_slot_time(Timestamp::from_timestamp_millis(1_000));
        let mut host = make_host(owner);
        let mut logger = Logger::default();
        let ctx: ReceiveContext = ExternContext::default();
        let result = record_deal(&ctx, &mut host, &mut logger);
        claim_eq!(
            result,
            Err(DealLogError::NotOwner),
            "non-owner must be rejected"
        );
        claim_eq!(host.state().deal_count, 0, "no deal recorded");
    }
}
