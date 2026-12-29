// The form after paying (Form in Booking.jsx), copied from Jyoti's Google Form. Every question is required.
// [key, question, short name for /admin and Excel, 'text' for a long answer or a list to choose from]
export const QUESTIONS = [
  ['name', 'Full Name'],
  ['age', 'Your Age', 'Age'],
  ['phone', 'Primary Contact Number'],
  ['role', 'What best describes your current professional role?', 'Role', ['Business Owner', 'Entrepreneur', 'Founder', 'Other']],
  ['monthly', 'YOUR MONTHLY TURNOVER / SALARY (PLEASE DO NOT mention WRONG - IMP FOR TRAINING You)', 'Monthly turnover / salary'],
  ['yearly', 'YOUR ANNUAL PROFIT / SAVING (PLEASE DO NOT mention WRONG - IMP FOR TRAINING You)', 'Annual profit / saving'],
  ['area', 'Describe the area of life you want to grow?', 'Area of life to grow', 'text'],
  ['block', 'What is preventing you from getting your dream life?', 'What is preventing them', 'text'],
  ['why', 'Why are you applying for Reality Rewired Program?', 'Why they are applying', 'text'],
  ['coaching', 'Have you tried any high level & personalised coaching before? If so, which one and what was the result? If No, then type "No"', 'Coaching before', 'text'],
  ['goals', 'What are your goals and expectations from joining this Reality Rewired Program?', 'Goals and expectations', 'text'],
  ['discovery', 'This zoom meeting is only a discovery call (not any consultation), to discuss whether we are fit to work together or not - ARE YOU AWARE OF THIS?', 'Knows it is only a discovery call'],
  ['price', 'Our reality rewired program has an investment of Rs 75,000 - ARE YOU AWARE OF THIS?', 'Knows the investment of Rs 75,000'],
  ['invest', 'If we both decide this program is right for you, are you willing to invest Rs 75,000 to work together and get access to high-level content and community.', 'Willing to invest Rs 75,000'],
]

export const PHONE = /^\+\d{11,15}$/ // with the country code
