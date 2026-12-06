'use strict';

/** Raised for any invalid user input. Carries a list of field-level problems. */
class ValidationError extends Error {
  constructor(issues) {
    const list = Array.isArray(issues) ? issues : [issues];
    super(list.map((i) => (i.field ? `${i.field}: ${i.message}` : i.message)).join('; '));
    this.name = 'ValidationError';
    this.issues = list;
    this.status = 400;
  }
}

/** Raised when required market data is missing or unusable. */
class MarketDataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MarketDataError';
    this.status = 422;
  }
}

/** Raised when a numerical routine cannot produce a trustworthy answer. */
class NumericalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NumericalError';
    this.status = 422;
  }
}

module.exports = { ValidationError, MarketDataError, NumericalError };
