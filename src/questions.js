// The form after paying (Form in Booking.jsx), first copied from Jyoti's Google Form. Every question is required.
// [key, question, short name for /admin and Excel, 'text' for a long answer or a list to choose from, small text below the question]
export const QUESTIONS = [
  ['name', 'Full Name'],
  ['age', 'Your Age', 'Age', ['Under 25', '25-34', '35-44', '45-54', '55+', 'Prefer not to say']],
  ['phone', 'Contact Number', '', '', 'Please use the number you paid with.'],
  ['role', 'What best describes your current profession?', 'Role', ['Business Owner', 'Entrepreneur', 'Founder', 'Professional', 'Other']],
  ['yearly', 'What is your annual turnover / package?', 'Annual turnover / package', '', '(Please provide accurate information. Do not enter incorrect details, as this is important for training purposes.)'],
  ['area', 'Which area of your life would you like to improve or grow in?', 'Area of life to grow', 'text'],
  ['block', 'What is preventing you from getting your dream life?', 'What is preventing them', 'text'],
  ['why', 'Why are you applying for Reality Rewired Program?', 'Why they are applying', 'text'],
  ['coaching', 'Have you previously experienced any personalised coaching? If yes, please mention the type of coaching and the results you achieved.', 'Coaching before', 'text', 'If not, simply type "No".'],
  ['goals', 'What are your goals and expectations from joining this Reality Rewired Program?', 'Goals and expectations', 'text'],
  ['discovery', 'Please note that this Zoom meeting is an initial discovery call, not a consultation. The purpose is to understand your requirements and explore whether the Reality Rewired Program is the right fit for you. Does this align with your expectations for the meeting?', 'About the discovery call'],
  ['price', 'The Reality Rewired Program requires an investment of ₹75,000. Would you be comfortable considering this investment if you are selected for the program?', 'About the ₹75,000 investment', '', 'Reply in Yes or No.'],
]

export const PHONE = /^\+\d{11,15}$/ // with the country code
