import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './motion.css'
import App from './App'
import { Form } from './Booking'

const paid = new URLSearchParams(location.search).has('booking') // Razorpay sends people back with ?booking=…

createRoot(document.getElementById('root')).render(<StrictMode>{paid ? <Form /> : <App />}</StrictMode>)
