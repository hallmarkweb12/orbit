document.addEventListener("DOMContentLoaded",()=>{
  const form=document.querySelector("#login-form, #register-form");
  if(!form) return;
  if(localStorage.getItem("orbit_token") && !location.pathname.endsWith("login.html") && !location.pathname.endsWith("register.html")) location.href="./chat.html";
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const button=form.querySelector("button[type=submit]"),message=form.querySelector(".form-message");
    button.disabled=true;button.textContent="Please wait…";message.textContent="";
    const values=Object.fromEntries(new FormData(form).entries());
    try{
      const path=form.id==="login-form"?"/auth/login":"/auth/register";
      const data=await API.request(path,{method:"POST",body:JSON.stringify(values)});
      localStorage.setItem("orbit_token",data.token);
      localStorage.setItem("orbit_user",JSON.stringify(data.user));
      location.href="./chat.html";
    }catch(err){message.textContent=err.message;message.className="form-message error";}
    finally{button.disabled=false;button.textContent=form.id==="login-form"?"Log in →":"Create account →";}
  });
});
