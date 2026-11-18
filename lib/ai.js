const axios = require('axios');

async function askGemini(prompt, apiKey, contextText = '') {
    if (!apiKey) {
        return {
            success: false,
            message: `⚠️ *Gemini API Key missing!*
Aap bilkul FREE API key le sakte hain:
1. https://aistudio.google.com/app/apikey par jayein.
2. "Create API Key" par click karein aur copy karein.
3. Bot ke \`config.json\` ya \`.env\` me \`geminiApiKey\` paste kar dein.`
        };
    }

    try {
        let fullPrompt = prompt;
        if (contextText) {
            fullPrompt = `Context/Referenced Message:\n"${contextText}"\n\nUser Request: ${prompt}`;
        }

        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
        
        const payload = {
            contents: [
                {
                    parts: [
                        {
                            text: fullPrompt
                        }
                    ]
                }
            ],
            generationConfig: {
                maxOutputTokens: 1024,
                temperature: 0.7
            }
        };

        const response = await axios.post(url, payload, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 15000
        });

        const reply = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (reply) {
            return {
                success: true,
                reply: reply.trim()
            };
        } else {
            return {
                success: false,
                message: '❌ Gemini se koi response generate nahi ho saka.'
            };
        }
    } catch (err) {
        console.error('Gemini API Error:', err.response?.data || err.message);
        const errMsg = err.response?.data?.error?.message || err.message;
        return {
            success: false,
            message: `❌ Gemini AI Error: ${errMsg}`
        };
    }
}

module.exports = { askGemini };
