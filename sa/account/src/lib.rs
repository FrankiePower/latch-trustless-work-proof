#![no_std]
#![allow(unused_imports)]
//! Latch-style smart account: OZ stellar-accounts 0.7.3 (same version as Latch), no upgradeability.
//! Rule 0 = Default rule with one External(ed25519 verifier, test key) signer (stands in for the passkey verifier).
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl, crypto::Hash, Address, Env, Map, String, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{
    self, AuthPayload, ContextRule, ContextRuleType, ExecutionEntryPoint, Signer, SmartAccount, SmartAccountError,
};

#[contract]
pub struct TwpAccount;

#[contractimpl]
impl TwpAccount {
    pub fn __constructor(e: &Env, signers: Vec<Signer>, policies: Map<Address, Val>) {
        smart_account::add_context_rule(e, &ContextRuleType::Default, &String::from_str(e, "owner"), None, &signers, &policies);
    }
}

#[contractimpl]
impl CustomAccountInterface for TwpAccount {
    type Error = SmartAccountError;
    type Signature = AuthPayload;
    fn __check_auth(e: Env, signature_payload: Hash<32>, signatures: AuthPayload, auth_contexts: Vec<Context>) -> Result<(), Self::Error> {
        smart_account::do_check_auth(&e, &signature_payload, &signatures, &auth_contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for TwpAccount {}

#[contractimpl(contracttrait)]
impl ExecutionEntryPoint for TwpAccount {}
