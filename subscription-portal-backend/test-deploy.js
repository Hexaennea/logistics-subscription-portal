const axios = require('axios');
async function test() {
    try {
        const res = await axios.post('https://subscription-portal-api-733wloy6qq-uc.a.run.app/api/auth/login', {
            email: 'akashkumardh07@gmail.com',
            password: 'password123'
        });
        const token = res.data.token;
        const formData = new FormData();
        formData.append('invoice_id', 'INV-2026-0006');
        formData.append('amount', '100');
        formData.append('payment_date', '2026-07-20');
        
        const res2 = await axios.post('https://subscription-portal-api-733wloy6qq-uc.a.run.app/api/payments', formData, {
            headers: { Authorization: 'Bearer ' + token }
        });
        console.log(res2.data);
    } catch (err) {
        console.error(err.response ? err.response.data : err.message);
    }
}
test();
