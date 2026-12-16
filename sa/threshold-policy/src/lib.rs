#![no_std]
//! Thin contract wrapper around OpenZeppelin stellar-accounts 0.7.3 `policies::simple_threshold` (unchanged library code).
//! Installed on a context rule with N signers and `{ threshold: M }`, it requires at least M authenticated signers.
use soroban_sdk::{auth::Context, contract, contractimpl, Address, Env, Vec};
use stellar_accounts::{policies::{simple_threshold::{self, SimpleThresholdAccountParams}, Policy}, smart_account::{ContextRule, Signer}};

#[contract]
pub struct ThresholdPolicy;

#[contractimpl]
impl Policy for ThresholdPolicy {
    type AccountParams = SimpleThresholdAccountParams;
    fn enforce(e: &Env, context: Context, authenticated_signers: Vec<Signer>, context_rule: ContextRule, smart_account: Address) {
        simple_threshold::enforce(e, &context, &authenticated_signers, &context_rule, &smart_account)
    }
    fn install(e: &Env, install_params: SimpleThresholdAccountParams, context_rule: ContextRule, smart_account: Address) {
        simple_threshold::install(e, &install_params, &context_rule, &smart_account)
    }
    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        simple_threshold::uninstall(e, &context_rule, &smart_account)
    }
}

#[contractimpl]
impl ThresholdPolicy {
    pub fn get_threshold(e: &Env, context_rule_id: u32, smart_account: Address) -> u32 {
        simple_threshold::get_threshold(e, context_rule_id, &smart_account)
    }
}
