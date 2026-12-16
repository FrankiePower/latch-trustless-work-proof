#![no_std]
//! Function-allowlist policy for OZ stellar-accounts 0.7.3.
//! Pair it with a CallContract(<escrow>) context rule: the rule pins the contract, this policy pins the function(s).
//! Because a rule with policies skips OZ's "all rule signers must sign" check, this policy re-imposes it.
use soroban_sdk::{auth::Context, contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Symbol, Vec};
use stellar_accounts::{policies::Policy, smart_account::{ContextRule, Signer}};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum FnPolicyError {
    NotInstalled = 4100,
    FunctionNotAllowed = 4101,
    NotAContractCall = 4102,
    MissingSigners = 4103,
}

#[contracttype]
pub enum Key { Allowed(Address, u32) }

#[contract]
pub struct FnPolicy;

#[contractimpl]
impl Policy for FnPolicy {
    type AccountParams = Vec<Symbol>;

    fn enforce(e: &Env, context: Context, authenticated_signers: Vec<Signer>, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() || authenticated_signers.len() != context_rule.signers.len() {
            panic_with_error!(e, FnPolicyError::MissingSigners);
        }
        let allowed: Vec<Symbol> = e.storage().persistent()
            .get(&Key::Allowed(smart_account.clone(), context_rule.id))
            .unwrap_or_else(|| panic_with_error!(e, FnPolicyError::NotInstalled));
        match context {
            Context::Contract(c) => {
                if !allowed.contains(&c.fn_name) { panic_with_error!(e, FnPolicyError::FunctionNotAllowed); }
            }
            _ => panic_with_error!(e, FnPolicyError::NotAContractCall),
        }
    }

    fn install(e: &Env, install_params: Vec<Symbol>, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        e.storage().persistent().set(&Key::Allowed(smart_account, context_rule.id), &install_params);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        e.storage().persistent().remove(&Key::Allowed(smart_account, context_rule.id));
    }
}

#[contractimpl]
impl FnPolicy {
    pub fn allowed(e: &Env, smart_account: Address, context_rule_id: u32) -> Option<Vec<Symbol>> {
        e.storage().persistent().get(&Key::Allowed(smart_account, context_rule_id))
    }
}
