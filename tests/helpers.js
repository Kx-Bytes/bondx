'use strict';
const { validateBond, validateValuationDate, validatePricing, validateScenarios } = require('../src/core/validation');
const { valueBond } = require('../src/core/engine');
const { D } = require('../src/core/decimal');

const BASE_BOND = Object.freeze({
  faceValue: '1000',
  couponRate: '0.05',
  issueDate: '2020-01-15',
  maturityDate: '2030-01-15',
  frequency: 2,
  dayCount: 'ACT/ACT',
});

/** Validate + value in one call, the way the service does it. */
function price(rawBond, valuationDate, pricing, scenariosBps = [], curve) {
  const bond = validateBond(rawBond);
  return valueBond({
    bond,
    settlement: validateValuationDate(valuationDate, bond),
    pricing: validatePricing(pricing),
    scenariosBps: validateScenarios(scenariosBps),
    curve,
  });
}

const dec = (s) => new D(s);

module.exports = { BASE_BOND, price, dec };
