use crate::{DealError, Voyage, BPS};
use anchor_lang::prelude::*;

pub(crate) fn calculate(
    voyage: &Voyage,
    owner_before: i64,
    charterer_before: i64,
) -> Result<(u64, u64)> {
    // i128 covers the sum of two i64 inputs and basis-point products without overflow.
    let shared_gain = i128::from(owner_before) + i128::from(charterer_before);
    require!(shared_gain > 0, DealError::NoSharedGain);
    let fee = (shared_gain * i128::from(voyage.fee_bps) / BPS).min(i128::from(voyage.fee_cap));
    let owner_net = (shared_gain - fee) * i128::from(voyage.owner_share_bps) / BPS;
    let charterer_net = shared_gain - fee - owner_net;
    require!(
        owner_net >= i128::from(voyage.owner_min)
            && charterer_net >= i128::from(voyage.charterer_min),
        DealError::BelowMinimumGain
    );
    let compensation = owner_net - i128::from(owner_before);
    require!(compensation >= 0, DealError::UnsupportedPayoutDirection);
    require!(
        compensation + fee <= i128::from(voyage.deposit_cap),
        DealError::PayoutAboveCap
    );
    Ok((compensation as u64, fee as u64))
}
