window.API = {
  base: localStorage.getItem("orbit_api") || "http://localhost:5000/api",
  token: () => localStorage.getItem("orbit_token"),
  async request(path,options={}) {
    const headers={"Content-Type":"application/json",...(options.headers||{})};
    if(this.token()) headers.Authorization=`Bearer ${this.token()}`;
    const response=await fetch(`${this.base}${path}`,{...options,headers});
    const data=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data.error||"Something went wrong.");
    return data;
  }
};
