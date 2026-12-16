#![no_std]
//! Function + milestone-index allowlist policy for OZ stellar-accounts 0.7.3.
//! Pair it with a CallContract(<escrow>) context rule. The rule pins the contract. This policy pins
//! the function name(s) and, when `milestones` is non-empty, requires the call's first argument to be
//! a u32 milestone index in that list (Trustless Work multi-release v1: approve_milestone(milestone_index, approver)).
//! A rule with policies skips OZ's "all rule signers must sign" check, so this policy re-imposes it.
use soroban_sdk::{auth::Context, contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Symbol, TryFromVal, Vec};
use stellar_accounts::{policies::Policy, smart_account::{ContextRule, Signer}};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MilestonePolicyError {
    NotInstalled = 4200,
    FunctionNotAllowed = 4201,
    NotAContractCall = 4202,
    MissingSigners = 4203,
    MilestoneNotAllowed = 4204,
}

#[contracttype]
#[derive(Clone)]
pub struct MilestoneScope { pub fns: Vec<Symbol>, pub milestones: Vec<u32> }

#[contracttype]
pub enum Key { Scope(Address, u32) }

#[contract]
pub struct MilestonePolicy;

#[contractimpl]
impl Policy for MilestonePolicy {
    type AccountParams = MilestoneScope;

    fn enforce(e: &Env, context: Context, authenticated_signers: Vec<Signer>, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() || authenticated_signers.len() != context_rule.signers.len() {
            panic_with_error!(e, MilestonePolicyError::MissingSigners);
        }
        let scope: MilestoneScope = e.storage().persistent()
            .get(&Key::Scope(smart_account.clone(), context_rule.id))
            .unwrap_or_else(|| panic_with_error!(e, MilestonePolicyError::NotInstalled));
        match context {
            Context::Contract(c) => {
                if !scope.fns.contains(&c.fn_name) { panic_with_error!(e, MilestonePolicyError::FunctionNotAllowed); }
                if !scope.milestones.is_empty() {
                    let idx = c.args.get(0).and_then(|v| u32::try_from_val(e, &v).ok())
                        .unwrap_or_else(|| panic_with_error!(e, MilestonePolicyError::MilestoneNotAllowed));
                    if !scope.milestones.contains(&idx) { panic_with_error!(e, MilestonePolicyError::MilestoneNotAllowed); }
                }
            }
            _ => panic_with_error!(e, MilestonePolicyError::NotAContractCall),
        }
    }

    fn install(e: &Env, install_params: MilestoneScope, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        e.storage().persistent().set(&Key::Scope(smart_account, context_rule.id), &install_params);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        e.storage().persistent().remove(&Key::Scope(smart_account, context_rule.id));
    }
}

#[contractimpl]
impl MilestonePolicy {
    pub fn scope(e: &Env, smart_account: Address, context_rule_id: u32) -> Option<MilestoneScope> {
        e.storage().persistent().get(&Key::Scope(smart_account, context_rule_id))
    }
}
