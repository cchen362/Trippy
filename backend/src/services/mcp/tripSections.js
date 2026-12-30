// Plan 45 W2: the opt-in sections of get_trip. Each is a thin read over the service the app's own screen uses,
// for the same viewer, and none of it enters getTripDetail or a default get_trip.
import { listCitableSavedPlaces } from '../savedPlaces.js';
import { listExpenses } from '../expenses.js';
import { listTripFacts } from '../documentFacts.js';
import { daysHoldingPlace } from '../../utils/placeInTrip.js';
import { formatMinor } from '../../utils/currency.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// D-45-3 (Plan 45): everyone's saves for the trip's cities, with who saved each (D-44-1) and the dates that hold it (D-44-12).
export function savedSection({ userId, tripId, days }) {
  return listCitableSavedPlaces(tripId, userId).map((entry) => ({
    savedId: entry.savedId,
    name: entry.place.name,
    localName: entry.place.localName,
    city: entry.cityName,
    countryCode: entry.countryCode || null,
    category: entry.place.category,
    description: entry.place.description || null,
    whyGo: entry.place.whyGo,
    estimatedDuration: entry.place.estimatedDuration,
    openingHours: entry.place.openingHours,
    listed: entry.listed,
    savedBy: entry.savedBy.map(({ displayName, isYou }) => ({ name: displayName, isYou })),
    inPlan: daysHoldingPlace(days, entry.place.name).map((day) => day.date),
  }));
}

export function describeSaved(saved) {
  const planned = saved.filter((place) => place.inPlan.length > 0).length;
  return ` ${count(saved.length, 'saved place')}, ${planned} in the plan.`;
}

// D-45-4 (Plan 45): costs are read here and changed in the app. `yourTotals` covers only what the viewer paid (Plan 20 decision 4).
// F-45-26: money is stored in minor units, so every amount goes out in words and a raw number says what it is.
export async function costsSection({ userId, tripId }) {
  const { expenses, totals, summaryCurrency } = await listExpenses(userId, tripId);
  // With no summary currency nothing is converted, so there is no total to state.
  const total = (amountMinor) => (summaryCurrency ? formatMinor(amountMinor, summaryCurrency) : null);
  return {
    summaryCurrency,
    yourTotals: {
      spent: total(totals.spent),
      awaitingRepayment: total(totals.awaitingRepayment),
      netShare: total(totals.netShare),
      notConverted: Object.entries(totals.unestimatedByCurrency).map(([currency, amountMinor]) => formatMinor(amountMinor, currency)),
    },
    expenses: expenses.map((expense) => ({
      id: expense.id,
      date: expense.expenseDate,
      title: expense.title,
      category: expense.category,
      note: expense.note,
      amount: formatMinor(expense.amount, expense.currency),
      amountMinor: expense.amount,
      currency: expense.currency,
      converted: expense.summaryAmount === null ? null : formatMinor(expense.summaryAmount, expense.summaryCurrency),
      paidBy: { name: expense.payerName, isYou: expense.payerUserId === userId },
      bookingId: expense.bookingId,
      owed: expense.owed.map((owed) => ({
        name: owed.name,
        amount: formatMinor(owed.amount, expense.currency),
        amountMinor: owed.amount,
        settled: owed.settled,
      })),
    })),
  };
}

export function describeCosts({ expenses, yourTotals }) {
  if (expenses.length === 0) return ' No costs.';
  const parts = [];
  if (yourTotals.spent !== null) parts.push(`you paid ${yourTotals.spent}, of which ${yourTotals.awaitingRepayment} is awaiting repayment`);
  if (yourTotals.notConverted.length) parts.push(`you paid ${yourTotals.notConverted.join(' + ')} with no conversion, so no total counts it`);
  return ` ${[count(expenses.length, 'cost'), ...parts].join('; ')}.`;
}

// D-45-7 (Plan 45): the stored conditions of each booking's documents. It only reads: asking never starts a document read.
// F-45-27: the two counts keep "nothing found" apart from "not read yet".
export function conditionsSection({ tripId, days }) {
  const { bookings, readsPending, readsHeld } = listTripFacts(tripId, { days });
  return {
    bookings: bookings.map(({ bookingId, facts }) => ({
      bookingId,
      facts: facts.map((fact) => ({
        kind: fact.kind,
        label: fact.label,
        text: fact.value,
        at: fact.at,
        tz: fact.tz,
        tzSource: fact.tzSource,
        appliesFrom: fact.appliesFrom,
        appliesTo: fact.appliesTo,
        quote: fact.quote,
        verified: fact.quoteVerified,
      })),
    })),
    readsPending,
    readsHeld: readsHeld.length,
  };
}

export function describeConditions({ bookings, readsPending, readsHeld }) {
  const facts = bookings.reduce((sum, booking) => sum + booking.facts.length, 0);
  const parts = [facts === 0 ? 'No conditions' : `${count(facts, 'condition')} on ${count(bookings.length, 'booking')}`];
  if (readsPending) parts.push(`${count(readsPending, 'document')} being read now`);
  if (readsHeld) parts.push(`${count(readsHeld, 'document')} not read while AI is paused`);
  return ` ${parts.join('; ')}.`;
}
