// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import BookingSheet from './BookingSheet.jsx';
import {
  EK355, EK007, OUT_JOURNEY, EK010, EK352, BACK_JOURNEY, CITADINES, LOWCOST_A,
} from './londonFixtures.js';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

function renderSheet(booking, extra = {}) {
  const all = [EK355, EK007, EK010, EK352, CITADINES, LOWCOST_A, booking];
  const props = {
    booking,
    journey: null,
    bookingsById: Object.fromEntries(all.map((b) => [b.id, b])),
    onClose: vi.fn(), onOpenLeg: vi.fn(), onEdit: vi.fn(),
    onOpenDocument: vi.fn(), confirmDocUrl: null, onAskRemoveDocument: vi.fn(), onCancelRemoveDocument: vi.fn(),
    onRemoveDocument: vi.fn(), removingDoc: false,
    facts: undefined, reading: undefined, readingName: undefined, arrived: false,
    expenses: [], onAddCost: vi.fn(), onEditExpense: vi.fn(),
    fileInputRef: { current: null }, onFileChange: vi.fn(), attaching: false, attachError: null,
    saving: false, confirmDelete: false, deleteError: null,
    onAskDelete: vi.fn(), onCancelDelete: vi.fn(), onConfirmDelete: vi.fn(),
    ...extra,
  };
  render(<BookingSheet {...props} />);
  return props;
}

const text = () => document.body.textContent;

describe('BookingSheet — a flight at its fullest (EK 355)', () => {
  it('reads as one leg of its journey, schedule first', () => {
    renderSheet(EK355, { journey: OUT_JOURNEY });
    const dialog = screen.getByRole('dialog', { name: 'Singapore to Dubai' });
    expect(within(dialog).getByText('Emirates · EK 355')).toBeInTheDocument();
    expect(within(dialog).getByText('Flight 1 of 2 to London')).toBeInTheDocument();
    for (const expected of ['21:00', '01:00', 'Singapore Changi', 'SIN · Terminal 1', 'DXB · Terminal 3', '8h 00m', 'Airbus A380-800']) {
      expect(dialog.textContent).toContain(expected);
    }
  });

  it('shows the figures, then the reference rows, then the note', () => {
    renderSheet(EK355, { journey: OUT_JOURNEY });
    const figures = [...document.querySelectorAll('.booking-figure-label')].map((n) => n.textContent);
    expect(figures).toEqual(['Seat', 'Cabin', 'Fare']);
    const values = [...document.querySelectorAll('.booking-figure-value')].map((n) => n.textContent);
    expect(values).toEqual(['23K', 'Business', 'Flex']);
    expect([...document.querySelectorAll('.booking-row-label')].map((n) => n.textContent)).toEqual(['Booking ref']);
    expect(document.querySelector('.booking-note').textContent).toContain('Transfer: Home to Changi confirmed');
    const order = ['.booking-sheet-schedule', '.booking-figures', '.booking-rows', '.booking-note'].map((sel) => (
      text().indexOf(document.querySelector(sel).textContent)
    ));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('links to the other leg and opens it on tap (D-40-24)', () => {
    const props = renderSheet(EK355, { journey: OUT_JOURNEY });
    const link = screen.getByRole('button', { name: 'Open EK 007' });
    expect(link.textContent).toContain('2h 10m');
    expect(link.textContent).toContain('In Dubai');
    expect(link.textContent).toContain('Then EK 007 to London');
    fireEvent.click(link);
    expect(props.onOpenLeg).toHaveBeenCalledWith(EK007);
  });

  it('puts the link before the schedule on the second leg', () => {
    const props = renderSheet(EK007, { journey: OUT_JOURNEY });
    expect(screen.getByText('Flight 2 of 2 from Singapore Changi')).toBeInTheDocument();
    const link = screen.getByRole('button', { name: 'Open EK 355' });
    expect(link.textContent).toContain('After EK 355 from Singapore Changi');
    expect(link.compareDocumentPosition(document.querySelector('.ladder-node')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(link);
    expect(props.onOpenLeg).toHaveBeenCalledWith(EK355);
  });

  it('puts Attach and Edit in the fixed footer, Edit not gold, and Delete at the end of the content (D-40-25)', () => {
    const props = renderSheet(EK355, { journey: OUT_JOURNEY });
    const footer = document.querySelector('.modal-shell-footer');
    const attach = within(footer).getByRole('button', { name: 'Attach' });
    const edit = within(footer).getByRole('button', { name: 'Edit booking' });
    expect(edit).not.toHaveClass('modal-action');
    fireEvent.click(edit);
    expect(props.onEdit).toHaveBeenCalled();
    expect(attach).toBeEnabled();
    expect(within(footer).queryByText(/delete/i)).toBeNull();
    const del = screen.getByRole('button', { name: 'Delete booking' });
    expect(footer.contains(del)).toBe(false);
    fireEvent.click(del);
    expect(props.onAskDelete).toHaveBeenCalled();
  });

  it('keeps the eyebrow the only gold on the sheet (no gold button)', () => {
    renderSheet(EK355, { journey: OUT_JOURNEY });
    expect(document.querySelectorAll('.modal-action')).toHaveLength(0);
  });
});

describe('BookingSheet — a flight with little held (D-40-5)', () => {
  it('draws no figure, row label, terminal, note, documents or conditions for what is absent', () => {
    renderSheet(LOWCOST_A);
    expect(document.querySelector('.booking-figures')).toBeNull();
    expect(document.querySelector('.booking-note')).toBeNull();
    expect([...document.querySelectorAll('.booking-row-label')].map((n) => n.textContent)).toEqual(['Booking ref']);
    for (const word of ['Seat', 'Cabin', 'Fare', 'Terminal', 'Note', 'Documents', 'Conditions', 'Baggage', 'Aircraft', 'not provided', 'undefined', 'null']) {
      expect(text()).not.toContain(word);
    }
    expect(screen.getByText('Singapore to Kuala Lumpur')).toBeInTheDocument();
    expect(document.querySelector('.ladder-link')).toBeNull();
  });

  it('never shows unlisted keys or Trippy\'s own keys', () => {
    renderSheet({
      ...EK355,
      detailsJson: { ...EK355.detailsJson, transfer: 'secret transfer', providerPayload: { x: 1 }, importedFrom: { a: 1 }, lookupStatus: 'ok', originCity: 'Singapore' },
    }, { journey: OUT_JOURNEY });
    for (const word of ['secret transfer', 'providerPayload', 'lookupStatus', 'importedFrom']) {
      expect(text()).not.toContain(word);
    }
  });

  it('preserves the whitespace of a multi-line note', () => {
    renderSheet({ ...EK355, detailsJson: { note: 'line one\nline two' } });
    expect(document.querySelector('.booking-note p:last-child')).toHaveStyle({ whiteSpace: 'pre-wrap' });
  });
});

describe('BookingSheet — every flight detail', () => {
  it('lists the reference and number rows in order, labelled from the details list', () => {
    renderSheet({
      ...EK352,
      detailsJson: {
        ...EK352.detailsJson, cabin: 'Premium Economy', fare: 'Flex Plus', agentReference: 'AGENT1', baggage: '40 kg',
        operatedBy: 'Emirates', ticketNumber: '176 0000 000 000', loyaltyNumber: 'EK 000 000 000', arrivalTerminal: '1',
      },
    }, { journey: BACK_JOURNEY });
    expect([...document.querySelectorAll('.booking-row-label')].map((n) => n.textContent)).toEqual([
      'Booking ref', 'Agent reference', 'Baggage', 'Operated by', 'Ticket number', 'Frequent flyer',
    ]);
    expect(text()).toContain('After EK 010 from London');
    expect(text()).toContain('Flight 2 of 2 from London');
    expect(text()).toContain('777-300ER');
  });
});

describe('BookingSheet — train', () => {
  const train = {
    id: 'g8501', type: 'train', title: 'G8501', confirmationRef: 'E382915477', origin: 'Chengdu East', destination: 'Chongqing North',
    startDatetime: '2027-06-10T09:02', endDatetime: '2027-06-10T10:30', originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai',
    documents: [], expenseSummary: { count: 0 },
    detailsJson: { trainNumber: 'G8501', originStation: 'Chengdu East', destinationStation: 'Chongqing North', originCity: 'Chengdu', destinationCity: 'Chongqing', seatClass: '二等座', coach: '06', seat: '11C', ticketNumber: 'T40 2217 0931', note: 'Bring the passport.' },
  };
  it('at its fullest shows class, coach and seat, then the reference and ticket', () => {
    renderSheet(train, { journey: { id: 'g8501', type: 'train', legIds: ['g8501'], legs: [{ id: 'g8501', minutes: 88 }], layovers: [] } });
    expect(screen.getByText('Train · G8501')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Chengdu to Chongqing' })).toBeInTheDocument();
    expect([...document.querySelectorAll('.booking-figure-label')].map((n) => n.textContent)).toEqual(['Class', 'Coach', 'Seat']);
    expect([...document.querySelectorAll('.booking-row-label')].map((n) => n.textContent)).toEqual(['Booking ref', 'Ticket number']);
    expect(text()).toContain('1h 28m');
    expect(document.querySelector('.ladder-link')).toBeNull();
    expect(text()).not.toContain('Flight');
  });
  it('at its sparsest shows the schedule and room for a cost, nothing else', () => {
    renderSheet({ ...train, confirmationRef: null, detailsJson: {} });
    expect(document.querySelector('.booking-figures')).toBeNull();
    expect(document.querySelector('.booking-rows')).toBeNull();
    expect(text()).toContain('Chengdu East');
    expect(screen.getByRole('button', { name: 'Add cost' })).toBeInTheDocument();
  });
});

describe('BookingSheet — hotel', () => {
  it('at its fullest: address, check-in and check-out with the nights between, and its rows', () => {
    renderSheet(CITADINES);
    expect(screen.getByText('Accommodation')).toBeInTheDocument();
    expect(screen.getByText('7-21 Goswell Rd., Barbican, London EC1M 7AH, UK')).toBeInTheDocument();
    expect(text()).toContain('Check-in');
    expect(text()).toContain('Check-out');
    expect(text()).toContain('4 nights');
    expect(text()).toContain('24 Jan');
    expect(text()).toContain('From 09:30');
    expect([...document.querySelectorAll('.booking-row-label')].map((n) => n.textContent)).toEqual(['Confirmation', 'Room']);
    expect(text()).toContain('Classic double, breakfast included');
    expect(text()).not.toContain('Phone');
    expect(text()).not.toContain('Meals');
    expect(text()).not.toContain('placeId');
    expect(text()).not.toContain('Greater London');
  });
  it('at its sparsest: dates only', () => {
    renderSheet({ ...CITADINES, confirmationRef: null, destination: null, detailsJson: {} });
    expect(document.querySelector('.booking-rows')).toBeNull();
    expect(document.querySelector('.booking-note')).toBeNull();
    expect(document.querySelector('.booking-sheet-lede')).toBeNull();
    expect(text()).toContain('4 nights');
  });
});

describe('BookingSheet — other', () => {
  const dinner = {
    id: 'o1', type: 'activity', title: 'Dinner, Hawksmoor Guildhall', confirmationRef: 'HX-48213', destination: '10 Basinghall Street',
    startDatetime: '2027-01-26T19:30', endDatetime: '2027-01-26T22:00', originTz: 'Europe/London', bookingSource: 'OpenTable',
    documents: [], expenseSummary: { count: 0 }, detailsJson: { agentReference: 'AGENT1', note: 'Table for six.' },
  };
  it('at its fullest: a when and a where, then its rows and note', () => {
    renderSheet(dinner);
    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(text()).toContain('19:30');
    expect(text()).toContain('10 Basinghall Street');
    expect(text()).toContain('2h 30m');
    expect(text()).toContain('Ends');
    expect([...document.querySelectorAll('.booking-row-label')].map((n) => n.textContent))
      .toEqual(['Confirmation', 'Agent reference', 'Booked via']);
    expect(document.querySelector('.booking-note').textContent).toContain('Table for six.');
  });
  it('at its sparsest: a day and a place', () => {
    renderSheet({ id: 'o2', type: 'other', title: 'Left luggage', destination: 'Paddington Station', startDatetime: '2027-01-29', documents: [], expenseSummary: { count: 0 }, detailsJson: {} });
    expect(text()).toContain('29 Jan');
    expect(text()).toContain('Friday');
    expect(text()).toContain('Paddington Station');
    expect(text()).not.toContain('Ends');
    expect(document.querySelector('.booking-rows')).toBeNull();
    expect(document.querySelector('.ladder-seg')).toBeNull();
  });
  it('with nothing to schedule draws no schedule block', () => {
    renderSheet({ id: 'o3', type: 'other', title: 'Misc', documents: [], expenseSummary: { count: 0 }, detailsJson: {} });
    expect(document.querySelector('.booking-sheet-schedule')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Misc' })).toBeInTheDocument();
  });
});

describe('BookingSheet — documents, costs and delete', () => {
  it('lists documents and costs, and leads with the delete review when a cost is linked', () => {
    const expense = { id: 'x1', title: 'Flights', amount: 648000, currency: 'SGD', payerName: 'Chee', category: 'transport' };
    const props = renderSheet(
      { ...EK355, documents: [{ url: '/a/1', mediaType: 'application/pdf', filename: 'Ticket.pdf', source: 'attachment' }] },
      { expenses: [expense], confirmDelete: true },
    );
    expect(screen.getByRole('button', { name: 'Ticket.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Ticket.pdf' })).toBeInTheDocument();
    expect(document.querySelector('.booking-cost').textContent).toContain('Flights');
    expect(screen.getByRole('button', { name: 'Add another cost' })).toBeInTheDocument();
    expect(document.querySelector('.modal-shell-footer')).toBeNull();
    fireEvent.click(document.querySelector('.booking-cost'));
    expect(props.onEditExpense).toHaveBeenCalledWith(expense);
  });
  it('asks twice before deleting a booking with no cost', () => {
    const props = renderSheet(EK355, { confirmDelete: true });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm?' }));
    expect(props.onConfirmDelete).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancelDelete).toHaveBeenCalled();
  });
  it('says Attaching… and disables Attach while a file is going up', () => {
    renderSheet(EK355, { attaching: true, attachError: 'Too big' });
    expect(screen.getByRole('button', { name: 'Attaching…' })).toBeDisabled();
    expect(screen.getByText('Too big')).toBeInTheDocument();
  });
});
