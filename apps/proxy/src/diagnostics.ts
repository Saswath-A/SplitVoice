/** Interpret upstream failures without returning upstream text, headers or secrets. */
export async function upstreamFailure(response:Response):Promise<{code:string;retryable:boolean}> {
 let text='';const reader=response.body?.getReader();
 if(reader){try{let bytes=0;while(bytes<16384){const part=await reader.read();if(part.done)break;bytes+=part.value.length;text+=new TextDecoder().decode(part.value.slice(0,16384));}}catch{/* Status remains useful when the body is unreadable. */}finally{await reader.cancel().catch(()=>{});}}
 const status=response.status;
 // Only these fixed categories leave the proxy. Never expose the matched text.
 if(/insufficient[_ -]?(quota|credits|balance)|quota[_ -]?(exceeded|exhausted)|billing|credit balance|payment required/i.test(text)||status===402)return {code:'quota-exhausted',retryable:false};
 if(/api[_ -]?key[_ -]?(invalid|expired)|invalid[_ -]?(api[_ -]?)?key|authentication_error/i.test(text)||status===401)return {code:'invalid-credentials',retryable:false};
 if(status===403)return {code:'permission-denied',retryable:false};
 if(/(?:deprecated|retired|unsupported)[^\n]{0,40}model|model[_ -]?(not[_ -]?found|decommissioned|not[_ -]?supported)|model[^\n]{0,90}(does not exist|not available|not supported|not found|not installed|deprecated|retired)/i.test(text))return {code:'model-unavailable',retryable:false};
 if(status===404)return {code:'endpoint-not-found',retryable:false};
 if(/failed to read (?:the )?file|unsupported audio|invalid (?:audio|file) (?:type|format)|audio[^\n]{0,60}(?:corrupt|truncated|decod)|(?:corrupt|truncated)[^\n]{0,40}audio/i.test(text))return {code:'invalid-audio',retryable:false};
 if(/response[_ -]?format|json[_ -]?schema|structured output|tool[_ -]?choice|function[_ -]?calling/i.test(text))return {code:'unsupported-format',retryable:false};
 if(/no speech|empty transcript|speech not detected/i.test(text))return {code:'no-speech',retryable:false};
 if(status===413)return {code:'request-too-large',retryable:false};
 if(status===429)return {code:'rate-limited',retryable:true};
 if(status>=500)return {code:'provider-unavailable',retryable:[500,502,503,504].includes(status)};
 return {code:'provider-rejected',retryable:false};
}
