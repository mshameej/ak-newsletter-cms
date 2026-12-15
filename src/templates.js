'use strict';
// The cover and story templates editors choose from. The email renderer (emailTemplate.js)
// draws each one; the editor shows only the fields a template uses, with these labels.

const COVER_TEMPLATES = [
  { id: 'classic', name: 'Classic crimson', desc: 'Crimson cover with the logo, headline and a rounded photo.' },
  { id: 'photo', name: 'Photo first', desc: 'A full-width photo on top, the headline on white below.' },
  { id: 'minimal', name: 'Clean white', desc: 'Light and centred: crimson logo, gold rule, crimson headline.' },
  { id: 'split', name: 'Split panel', desc: 'Headline on crimson beside the photo. Stacks on phones.' },
  { id: 'celebration', name: 'Celebration', desc: 'Warm gold cover for awards, winners and milestones.' },
  { id: 'leader', name: 'Leadership message', desc: 'Crimson cover, then a message with the leader\'s photo and name.', leader: true },
];

// fields: which inputs the editor shows for the template, with their labels. Missing = hidden.
const STORY_TEMPLATES = [
  {
    id: 'standard', name: 'Feature story', desc: 'Photo across the top, then the text and a button.',
    fields: { kicker: 'Label (e.g. Business update)', heading: 'Heading', image: 'Photo (shown across the top, 1200×600)', body: 'Text', cta: true },
  },
  {
    id: 'side', name: 'Photo beside text', desc: 'Compact card with the photo on the left.',
    fields: { kicker: 'Label (e.g. People)', heading: 'Heading', image: 'Photo (shown beside the text)', body: 'Text', cta: true },
  },
  {
    id: 'spotlight', name: 'Employee spotlight', desc: 'Round portrait, name and role, centred.',
    fields: { kicker: 'Label (e.g. Employee of the quarter)', heading: 'Name', subheading: 'Role & department', image: 'Portrait photo (square works best)', body: 'Their story', cta: true },
  },
  {
    id: 'event', name: 'Event / date', desc: 'Calendar date block with time and location.',
    fields: { kicker: 'Label (e.g. Save the date)', heading: 'Event name', event: true, image: 'Photo (optional)', body: 'Details', cta: true },
  },
  {
    id: 'highlight', name: 'Highlight', desc: 'Crimson card for big news, reminders or key numbers.',
    fields: { kicker: 'Label (e.g. Reminder)', heading: 'Heading', image: 'Photo (optional)', body: 'Text', cta: true },
  },
  {
    id: 'quote', name: 'Quote', desc: 'A pull quote with the person\'s name and headshot.',
    fields: { body: 'Quote', heading: 'Person\'s name', kicker: 'Role / title', image: 'Headshot (optional)' },
  },
];

const COVER_IDS = COVER_TEMPLATES.map((t) => t.id);
const STORY_IDS = STORY_TEMPLATES.map((t) => t.id);

module.exports = { COVER_TEMPLATES, STORY_TEMPLATES, COVER_IDS, STORY_IDS };
